package br.org.escudolivre

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Log
import org.json.JSONObject
import java.io.BufferedReader
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Servico VPN Local do Escudo Livre (sem root).
 * Intercepta apenas consultas DNS (10.66.0.2:53), analisa o dominio em tempo real
 * usando CasinoDetector e responde NXDOMAIN para cassinos online e clandestinos.
 */
class CasinoVpnService : VpnService() {

    companion object {
        const val ACTION_START = "br.org.escudolivre.START_VPN"
        const val ACTION_STOP = "br.org.escudolivre.STOP_VPN"
        private const val TAG = "EscudoVpnService"
        private const val CHANNEL_ID = "escudo_livre_vpn"
        private const val VPN_ADDRESS = "10.66.0.1"
        private const val VIRTUAL_DNS = "10.66.0.2"
        private const val UPSTREAM_DNS = "1.1.1.1"
        val isRunning = AtomicBoolean(false)
    }

    private var vpnInterface: ParcelFileDescriptor? = null
    private var workerThread: Thread? = null
    private val lastServerAlertAt = AtomicLong(0L)

    private fun notifyGuardianServerAsync(blockedDomain: String) {
        val now = System.currentTimeMillis()
        val prev = lastServerAlertAt.get()
        if (now - prev < 5 * 60 * 1000L) return // Anti-spam 5 minutos
        lastServerAlertAt.set(now)

        val serverUrl = ShieldPrefs.getServerUrl(this)
        val profileId = ShieldPrefs.getProfileId(this)
        if (serverUrl.isBlank()) return

        Thread {
            try {
                val url = URL("${serverUrl.trimEnd('/')}/api/blocked-attempt")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 4000
                    readTimeout = 4000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("X-Escudo-Profile", profileId)
                }
                val body = """{"domain":"$blockedDomain","source":"android-vpn","score":100}"""
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {}
        }.start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopVpn()
            return START_NOT_STICKY
        }
        startVpn()
        return START_STICKY
    }

    private fun startVpn() {
        if (isRunning.get()) return
        startForeground(1001, buildNotification("Escudo Livre ativo — bloqueando cassinos online"))

        val builder = Builder()
            .setSession("Escudo Livre")
            .addAddress(VPN_ADDRESS, 32)
            .addDnsServer(VIRTUAL_DNS)
            .addRoute(VIRTUAL_DNS, 32) // Roteia apenas DNS para economizar bateria e manter velocidade maxima
            .setMtu(1500)

        vpnInterface = builder.establish() ?: run {
            stopSelf()
            return
        }

        isRunning.set(true)
        syncBlocklistFromServerAsync()
        workerThread = Thread(::runDnsLoop, "EscudoDnsLoop").apply { start() }
    }

    private fun syncBlocklistFromServerAsync() {
        val serverUrl = ShieldPrefs.getServerUrl(this)
        val profileId = ShieldPrefs.getProfileId(this)
        if (serverUrl.isBlank()) return

        Thread {
            try {
                val url = URL("${serverUrl.trimEnd('/')}/api/blocklist")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 5000
                    readTimeout = 5000
                    setRequestProperty("X-Escudo-Profile", profileId)
                }
                if (conn.responseCode == 200) {
                    val text = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
                    val json = JSONObject(text)
                    val arr = json.optJSONArray("domains")
                    if (arr != null) {
                        val list = ArrayList<String>(arr.length())
                        for (i in 0 until arr.length()) {
                            val d = arr.optString(i, "")
                            if (d.isNotBlank()) list.add(d)
                        }
                        CasinoDetector.addBlockedDomains(list)
                        Log.i(TAG, "Blocklist sincronizada do servidor: ${list.size} dominios")
                    }
                }
                conn.disconnect()
            } catch (_: Exception) {}
        }.start()
    }

    private fun stopVpn() {
        isRunning.set(false)
        workerThread?.interrupt()
        try {
            vpnInterface?.close()
        } catch (_: Exception) {}
        vpnInterface = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun runDnsLoop() {
        val fd = vpnInterface?.fileDescriptor ?: return
        val input = FileInputStream(fd)
        val output = FileOutputStream(fd)
        val packet = ByteArray(32767)

        while (isRunning.get() && !Thread.currentThread().isInterrupted) {
            try {
                val len = input.read(packet)
                if (len <= 0) continue
                handleIpPacket(packet, len, output)
            } catch (e: Exception) {
                if (isRunning.get()) Log.w(TAG, "Erro lendo pacote VPN: ${e.message}")
            }
        }
    }

    private fun handleIpPacket(pkt: ByteArray, length: Int, output: FileOutputStream) {
        if (length < 28) return
        val version = (pkt[0].toInt() shr 4) and 0xF
        if (version != 4) return // Apenas IPv4 neste loop
        val ihl = (pkt[0].toInt() and 0xF) * 4
        val protocol = pkt[9].toInt() and 0xFF
        if (protocol != 17 || length < ihl + 8) return // UDP = 17

        val dstPort = ((pkt[ihl + 2].toInt() and 0xFF) shl 8) or (pkt[ihl + 3].toInt() and 0xFF)
        if (dstPort != 53) return

        val dnsOffset = ihl + 8
        val dnsLen = length - dnsOffset
        if (dnsLen < 12) return

        val dnsQuery = pkt.copyOfRange(dnsOffset, length)
        val queriedDomain = extractDnsDomain(dnsQuery)

        val dnsResponse: ByteArray = if (queriedDomain != null && CasinoDetector.shouldBlockDomain(queriedDomain)) {
            Log.i(TAG, "BLOQUEADO: $queriedDomain")
            notifyGuardianServerAsync(queriedDomain)
            buildNxDomainResponse(dnsQuery)
        } else {
            forwardDnsQuery(dnsQuery) ?: return
        }

        val responsePacket = buildUdpIpResponse(pkt, ihl, dnsResponse)
        synchronized(output) {
            output.write(responsePacket)
        }
    }

    private fun extractDnsDomain(dns: ByteArray): String? {
        if (dns.size <= 12) return null
        val sb = StringBuilder()
        var idx = 12
        while (idx < dns.size) {
            val labelLen = dns[idx].toInt() and 0xFF
            if (labelLen == 0) break
            if (idx + 1 + labelLen > dns.size) return null
            if (sb.isNotEmpty()) sb.append('.')
            sb.append(String(dns, idx + 1, labelLen, Charsets.US_ASCII))
            idx += 1 + labelLen
        }
        return sb.toString().lowercase().ifEmpty { null }
    }

    private fun buildNxDomainResponse(query: ByteArray): ByteArray {
        if (query.size < 12) return query.copyOf()
        // Encontra o fim exato da secao Question para remover EDNS0 OPT extra
        var idx = 12
        while (idx < query.size) {
            val labelLen = query[idx].toInt() and 0xFF
            if (labelLen == 0) {
                idx += 1
                break
            }
            if ((labelLen and 0xC0) == 0xC0) break
            idx += 1 + labelLen
        }
        val questionEnd = if (idx + 4 <= query.size) idx + 4 else query.size
        val resp = query.copyOfRange(0, questionEnd)
        // Flags: QR=1 (response), RD=mantido, RA=1, RCODE=3 (NXDOMAIN)
        resp[2] = ((query[2].toInt() and 0x01) or 0x80).toByte()
        resp[3] = (0x83).toByte()
        resp[4] = 0; resp[5] = 1 // QDCOUNT = 1
        resp[6] = 0; resp[7] = 0 // ANCOUNT = 0
        resp[8] = 0; resp[9] = 0 // NSCOUNT = 0
        resp[10] = 0; resp[11] = 0 // ARCOUNT = 0
        return resp
    }

    private fun forwardDnsQuery(query: ByteArray): ByteArray? {
        val socket = DatagramSocket()
        return try {
            protect(socket)
            socket.soTimeout = 2500
            val upstream = InetAddress.getByName(UPSTREAM_DNS)
            socket.send(DatagramPacket(query, query.size, upstream, 53))
            val recvBuf = ByteArray(1500)
            val recvPkt = DatagramPacket(recvBuf, recvBuf.size)
            socket.receive(recvPkt)
            recvBuf.copyOf(recvPkt.length)
        } catch (_: Exception) {
            null
        } finally {
            socket.close()
        }
    }

    private fun buildUdpIpResponse(reqPkt: ByteArray, reqIhl: Int, dnsPayload: ByteArray): ByteArray {
        val ipHeaderLen = 20
        val udpHeaderLen = 8
        val totalLen = ipHeaderLen + udpHeaderLen + dnsPayload.size
        val out = ByteArray(totalLen)
        val buf = ByteBuffer.wrap(out)

        // IPv4 Header (troca src <-> dst)
        out[0] = 0x45.toByte()
        out[1] = 0
        buf.putShort(2, totalLen.toShort())
        buf.putShort(4, 0)
        buf.putShort(6, 0x4000.toShort())
        out[8] = 64
        out[9] = 17 // UDP
        buf.putShort(10, 0)
        System.arraycopy(reqPkt, 16, out, 12, 4) // src = req dst
        System.arraycopy(reqPkt, 12, out, 16, 4) // dst = req src
        buf.putShort(10, computeChecksum(out, 0, ipHeaderLen).toShort())

        // UDP Header (troca portas)
        out[20] = reqPkt[reqIhl + 2]
        out[21] = reqPkt[reqIhl + 3]
        out[22] = reqPkt[reqIhl]
        out[23] = reqPkt[reqIhl + 1]
        buf.putShort(24, (udpHeaderLen + dnsPayload.size).toShort())
        buf.putShort(26, 0) // Checksum UDP opcional em IPv4

        System.arraycopy(dnsPayload, 0, out, ipHeaderLen + udpHeaderLen, dnsPayload.size)
        return out
    }

    private fun computeChecksum(data: ByteArray, offset: Int, length: Int): Int {
        var sum = 0
        var i = offset
        while (i < offset + length) {
            val word = ((data[i].toInt() and 0xFF) shl 8) or (data[i + 1].toInt() and 0xFF)
            sum += word
            i += 2
        }
        while ((sum shr 16) != 0) {
            sum = (sum and 0xFFFF) + (sum shr 16)
        }
        return sum.inv() and 0xFFFF
    }

    private fun buildNotification(text: String): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Proteção Escudo Livre",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
            return Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("Escudo Livre")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setOngoing(true)
                .build()
        }
        @Suppress("DEPRECATION")
        return Notification.Builder(this)
            .setContentTitle("Escudo Livre")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .build()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Mantem a protecao ativa mesmo se o usuario fechar o app na tela de "Apps Recentes"
        if (ShieldPrefs.isArmed(this)) {
            val restartIntent = Intent(applicationContext, CasinoVpnService::class.java).apply {
                action = ACTION_START
            }
            startForegroundService(restartIntent)
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onRevoke() {
        // Se o usuario tentar derrubar a VPN enquanto armado, abre a tela de reflexao imediatamente
        if (ShieldPrefs.isArmed(this)) {
            val panicIntent = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("OPEN_PANIC", true)
            }
            startActivity(panicIntent)
        }
        stopVpn()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopVpn()
        super.onDestroy()
    }
}
