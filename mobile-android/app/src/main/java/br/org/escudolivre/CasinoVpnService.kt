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
import java.util.concurrent.ConcurrentLinkedDeque
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Servico VPN Local do Escudo Livre (sem root).
 * Intercepta DNS IPv4 (10.66.0.2:53) e IPv6 (fd66::2:53), bloqueia bypasses DoH/DoT
 * de navegadores (Chrome/Private DNS) e filtra 736 mil+ dominios + heuristica em tempo real.
 */
class CasinoVpnService : VpnService() {

    companion object {
        const val ACTION_START = "br.org.escudolivre.START_VPN"
        const val ACTION_STOP = "br.org.escudolivre.STOP_VPN"
        private const val TAG = "EscudoVpnService"
        private const val CHANNEL_ID = "escudo_livre_vpn"
        private const val VPN_ADDRESS = "10.66.0.1"
        private const val VIRTUAL_DNS = "10.66.0.2"
        private const val VPN_ADDRESS_V6 = "fd66::1"
        private const val VIRTUAL_DNS_V6 = "fd66::2"
        private const val UPSTREAM_DNS = "1.1.1.1"
        private const val UPSTREAM_DNS_FALLBACK = "8.8.8.8"
        val isRunning = AtomicBoolean(false)

        private val DOH_IPV4_BLACKHOLES = listOf(
            "8.8.8.8", "8.8.4.4",
            "1.1.1.1", "1.0.0.1",
            "104.16.248.249", "104.16.249.249",
            "9.9.9.9", "9.9.9.10", "9.9.9.11", "149.112.112.112",
            "208.67.222.222", "208.67.220.220",
            "94.140.14.14", "94.140.15.15", "94.140.14.140", "94.140.14.141", "94.140.14.15", "94.140.15.16"
        )

        private val DOH_IPV4_PREFIX_BLACKHOLES = listOf(
            "45.90.28.0" to 24,
            "45.90.30.0" to 24,
            "76.76.2.0" to 24,
            "76.76.10.0" to 24,
            "185.228.168.0" to 24,
            "185.228.169.0" to 24
        )

        private val DOH_IPV6_BLACKHOLES = listOf(
            "2001:4860:4860::8888", "2001:4860:4860::8844",
            "2606:4700:4700::1111", "2606:4700:4700::1001",
            "2606:4700::6810:f8f9", "2606:4700::6810:f9f9",
            "2620:fe::fe", "2620:fe::9", "2620:fe::10", "2620:fe::11",
            "2a10:50c0::ad1:ff", "2a10:50c0::ad2:ff"
        )

        private val recentAllowedDns = ConcurrentLinkedDeque<Pair<Long, String>>()

        fun recordAllowedDomain(domain: String) {
            val clean = domain.trim().lowercase().removePrefix("www.").removeSuffix(".")
            if (clean.isEmpty() || !clean.contains(".") || CasinoDetector.isSafeOrInfraDomain(clean)) return
            recentAllowedDns.addFirst(System.currentTimeMillis() to clean)
            while (recentAllowedDns.size > 60) {
                recentAllowedDns.pollLast()
            }
        }

        fun getRecentSuspiciousDomains(windowMs: Long = 25_000L, maxResults: Int = 2): List<String> {
            val cutoff = System.currentTimeMillis() - windowMs
            val result = ArrayList<String>(maxResults)
            for ((ts, dom) in recentAllowedDns) {
                if (ts < cutoff) break
                if (CasinoDetector.isSafeOrInfraDomain(dom)) continue
                val root = CasinoDetector.extractRegistrableRoot(dom)
                if (root.contains(".") && !CasinoDetector.isSafeOrInfraDomain(root) && !result.contains(root)) {
                    result.add(root)
                    if (result.size >= maxResults) break
                }
            }
            return result
        }
    }

    private var vpnInterface: ParcelFileDescriptor? = null
    private var workerThread: Thread? = null
    private var heartbeatThread: Thread? = null
    private var dnsExecutor: ExecutorService? = null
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
        if (!LicenseGuard.canRunProtection(this)) {
            stopVpn()
            return
        }
        if (isRunning.get()) return
        startForeground(1001, buildNotification("Cartada Final ativo — bloqueando cassinos online"))

        Thread { CasinoDetector.ensureLoaded(applicationContext) }.start()

        val builder = Builder()
            .setSession("Cartada Final")
            .addAddress(VPN_ADDRESS, 32)
            .addDnsServer(VIRTUAL_DNS)
            .addRoute(VIRTUAL_DNS, 32)
            .setMtu(1500)

        try {
            builder.addDisallowedApplication(packageName)
        } catch (_: Exception) {}

        for (ip in DOH_IPV4_BLACKHOLES) {
            try {
                builder.addRoute(ip, 32)
            } catch (_: Exception) {}
        }
        for ((net, prefix) in DOH_IPV4_PREFIX_BLACKHOLES) {
            try {
                builder.addRoute(net, prefix)
            } catch (_: Exception) {}
        }

        try {
            builder.addAddress(VPN_ADDRESS_V6, 128)
            builder.addDnsServer(VIRTUAL_DNS_V6)
            builder.addRoute(VIRTUAL_DNS_V6, 128)
            for (ip6 in DOH_IPV6_BLACKHOLES) {
                try {
                    builder.addRoute(ip6, 128)
                } catch (_: Exception) {}
            }
        } catch (e: Exception) {
            Log.w(TAG, "IPv6 VPN nao suportado neste aparelho: ${e.message}")
        }

        vpnInterface = builder.establish() ?: run {
            stopSelf()
            return
        }

        isRunning.set(true)
        ShieldWatchdogReceiver.schedule(applicationContext)
        dnsExecutor = Executors.newFixedThreadPool(8)
        syncBlocklistFromServerAsync()
        workerThread = Thread(::runDnsLoop, "EscudoDnsLoop").apply { start() }
        heartbeatThread?.interrupt()
        heartbeatThread = Thread(::runHeartbeatLoop, "EscudoHeartbeatLoop").apply { start() }
    }

    private fun runHeartbeatLoop() {
        while (isRunning.get() && !Thread.currentThread().isInterrupted) {
            sendHeartbeatToServer()
            try {
                Thread.sleep(5 * 60 * 1000L)
            } catch (_: InterruptedException) {
                break
            }
        }
    }

    private fun sendHeartbeatToServer() {
        val serverUrl = ShieldPrefs.getServerUrl(this)
        val profileId = ShieldPrefs.getProfileId(this)
        if (serverUrl.isBlank()) return
        try {
            val url = URL("${serverUrl.trimEnd('/')}/api/heartbeat")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 4000
                readTimeout = 4000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("X-Escudo-Profile", profileId)
            }
            val body = JSONObject().apply {
                put("platform", "android")
                put("armed", ShieldPrefs.isArmed(this@CasinoVpnService))
                put("vpnRunning", isRunning.get())
                put("visualSentinelActive", VisualSentinelService.isRunning.get())
                put("version", "1.8.5")
            }.toString()
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
            conn.responseCode
            conn.disconnect()
        } catch (_: Exception) {}
    }

    private fun syncBlocklistFromServerAsync() {
        LicenseGuard.syncWithServerAsync(applicationContext) { st ->
            if (!st.allowed) {
                stopVpn()
            }
        }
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
        heartbeatThread?.interrupt()
        heartbeatThread = null
        workerThread?.interrupt()
        workerThread = null
        dnsExecutor?.shutdownNow()
        dnsExecutor = null
        try {
            vpnInterface?.close()
        } catch (_: Exception) {}
        vpnInterface = null
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun runDnsLoop() {
        // Garante que todos os 736 mil+ dominios estejam carregados ANTES do primeiro pacote DNS
        CasinoDetector.ensureLoaded(applicationContext)
        val fd = vpnInterface?.fileDescriptor ?: return
        val input = FileInputStream(fd)
        val output = FileOutputStream(fd)
        val packet = ByteArray(32767)

        while (isRunning.get() && !Thread.currentThread().isInterrupted) {
            try {
                val len = input.read(packet)
                if (len <= 0) continue
                val copy = packet.copyOf(len)
                val exec = dnsExecutor
                if (exec != null && !exec.isShutdown) {
                    try {
                        exec.execute { handleIpPacket(copy, len, output) }
                    } catch (_: RejectedExecutionException) {}
                }
            } catch (e: Exception) {
                if (isRunning.get()) Log.w(TAG, "Erro lendo pacote VPN: ${e.message}")
            }
        }
    }

    private fun handleIpPacket(pkt: ByteArray, length: Int, output: FileOutputStream) {
        if (length < 28) return
        val version = (pkt[0].toInt() shr 4) and 0xF
        val dnsOffset: Int
        val ipHeaderLen: Int

        when (version) {
            4 -> {
                val ihl = (pkt[0].toInt() and 0xF) * 4
                if (ihl < 20 || length < ihl + 8) return
                val protocol = pkt[9].toInt() and 0xFF
                if (protocol == 6) {
                    // TCP para IP DoH/DoT blackholed (ex: Chrome 8.8.8.8:443 ou 104.16.248.249:443):
                    // responde RST instantaneo para o navegador voltar ao DNS local da VPN sem travar
                    val rst = buildTcpRstIpv4(pkt, ihl, length)
                    if (rst != null) {
                        synchronized(output) {
                            try {
                                if (isRunning.get()) output.write(rst)
                            } catch (_: Exception) {}
                        }
                    }
                    return
                }
                if (protocol != 17) return // UDP = 17
                val dstPort = ((pkt[ihl + 2].toInt() and 0xFF) shl 8) or (pkt[ihl + 3].toInt() and 0xFF)
                if (dstPort != 53) return // Bloqueia silenciosamente DoH QUIC (443) nos IPs blackhole
                ipHeaderLen = ihl
                dnsOffset = ihl + 8
            }
            6 -> {
                if (length < 48) return
                val nextHeader = pkt[6].toInt() and 0xFF
                if (nextHeader != 17) return // UDP = 17
                val dstPort = ((pkt[42].toInt() and 0xFF) shl 8) or (pkt[43].toInt() and 0xFF)
                if (dstPort != 53) return
                ipHeaderLen = 40
                dnsOffset = 48
            }
            else -> return
        }

        val dnsLen = length - dnsOffset
        if (dnsLen < 12) return

        val dnsQuery = pkt.copyOfRange(dnsOffset, length)
        val queriedDomain = extractDnsDomain(dnsQuery)

        val dnsResponse: ByteArray = if (queriedDomain != null && CasinoDetector.isDohBypassDomain(queriedDomain)) {
            buildNxDomainResponse(dnsQuery)
        } else if (queriedDomain != null && CasinoDetector.shouldBlockDomain(queriedDomain)) {
            Log.i(TAG, "BLOQUEADO: $queriedDomain")
            notifyGuardianServerAsync(queriedDomain)
            buildNxDomainResponse(dnsQuery)
        } else {
            if (queriedDomain != null) {
                recordAllowedDomain(queriedDomain)
            }
            forwardDnsQuery(dnsQuery) ?: return
        }

        val responsePacket = if (version == 4) {
            buildUdpIpResponse(pkt, ipHeaderLen, dnsResponse)
        } else {
            buildUdpIpv6Response(pkt, dnsResponse)
        }

        synchronized(output) {
            try {
                if (isRunning.get()) output.write(responsePacket)
            } catch (_: Exception) {}
        }
    }

    private fun extractDnsDomain(dns: ByteArray): String? {
        if (dns.size <= 12) return null
        val sb = StringBuilder()
        var idx = 12
        while (idx < dns.size) {
            val labelLen = dns[idx].toInt() and 0xFF
            if (labelLen == 0) break
            if ((labelLen and 0xC0) == 0xC0) break
            if (idx + 1 + labelLen > dns.size) return null
            if (sb.isNotEmpty()) sb.append('.')
            sb.append(String(dns, idx + 1, labelLen, Charsets.US_ASCII))
            idx += 1 + labelLen
        }
        return sb.toString().lowercase().ifEmpty { null }
    }

    private fun buildNxDomainResponse(query: ByteArray): ByteArray {
        if (query.size < 12) return query.copyOf()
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
        resp[2] = ((query[2].toInt() and 0x01) or 0x80).toByte()
        resp[3] = (0x83).toByte()
        resp[4] = 0; resp[5] = 1
        resp[6] = 0; resp[7] = 0
        resp[8] = 0; resp[9] = 0
        resp[10] = 0; resp[11] = 0
        return resp
    }

    private fun forwardDnsQuery(query: ByteArray): ByteArray? {
        return sendUdpDns(query, UPSTREAM_DNS, 1800) ?: sendUdpDns(query, UPSTREAM_DNS_FALLBACK, 2200)
    }

    private fun sendUdpDns(query: ByteArray, upstreamHost: String, timeoutMs: Int): ByteArray? {
        val socket = DatagramSocket()
        return try {
            protect(socket)
            socket.soTimeout = timeoutMs
            val upstream = InetAddress.getByName(upstreamHost)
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

    private fun buildTcpRstIpv4(reqPkt: ByteArray, reqIhl: Int, reqLen: Int): ByteArray? {
        if (reqLen < reqIhl + 20) return null
        val tcpFlags = reqPkt[reqIhl + 13].toInt() and 0xFF
        if ((tcpFlags and 0x04) != 0) return null // Nao responder RST para outro RST

        val ipLen = 20
        val tcpLen = 20
        val totalLen = ipLen + tcpLen
        val out = ByteArray(totalLen)
        val buf = ByteBuffer.wrap(out)

        // Cabecalho IPv4
        out[0] = 0x45.toByte()
        out[1] = 0
        buf.putShort(2, totalLen.toShort())
        buf.putShort(4, 0)
        buf.putShort(6, 0x4000.toShort())
        out[8] = 64
        out[9] = 6 // TCP
        buf.putShort(10, 0)
        System.arraycopy(reqPkt, 16, out, 12, 4) // src = req dst
        System.arraycopy(reqPkt, 12, out, 16, 4) // dst = req src
        buf.putShort(10, computeChecksum(out, 0, ipLen).toShort())

        // Cabecalho TCP (20 bytes)
        out[20] = reqPkt[reqIhl + 2]
        out[21] = reqPkt[reqIhl + 3]
        out[22] = reqPkt[reqIhl]
        out[23] = reqPkt[reqIhl + 1]

        val reqSeq = ByteBuffer.wrap(reqPkt, reqIhl + 4, 4).int
        val reqAck = ByteBuffer.wrap(reqPkt, reqIhl + 8, 4).int
        val isSyn = (tcpFlags and 0x02) != 0
        val isAck = (tcpFlags and 0x10) != 0

        if (isAck && !isSyn) {
            buf.putInt(24, reqAck)
            buf.putInt(28, 0)
            out[32] = 0x50.toByte()
            out[33] = 0x04.toByte() // RST
        } else {
            buf.putInt(24, 0)
            buf.putInt(28, reqSeq + 1)
            out[32] = 0x50.toByte()
            out[33] = 0x14.toByte() // RST + ACK
        }
        buf.putShort(34, 0)
        buf.putShort(36, 0)
        buf.putShort(38, 0)

        // Pseudo-cabecalho IPv4 + checksum TCP
        var sum = 0
        for (i in 12 until 20 step 2) {
            sum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        sum += 6
        sum += tcpLen
        for (i in ipLen until totalLen step 2) {
            sum += ((out[i].toInt() and 0xFF) shl 8) or (out[i + 1].toInt() and 0xFF)
        }
        while ((sum shr 16) != 0) {
            sum = (sum and 0xFFFF) + (sum shr 16)
        }
        buf.putShort(36, (sum.inv() and 0xFFFF).toShort())
        return out
    }

    private fun buildUdpIpResponse(reqPkt: ByteArray, reqIhl: Int, dnsPayload: ByteArray): ByteArray {
        val ipHeaderLen = 20
        val udpHeaderLen = 8
        val totalLen = ipHeaderLen + udpHeaderLen + dnsPayload.size
        val out = ByteArray(totalLen)
        val buf = ByteBuffer.wrap(out)

        out[0] = 0x45.toByte()
        out[1] = 0
        buf.putShort(2, totalLen.toShort())
        buf.putShort(4, 0)
        buf.putShort(6, 0x4000.toShort())
        out[8] = 64
        out[9] = 17
        buf.putShort(10, 0)
        System.arraycopy(reqPkt, 16, out, 12, 4)
        System.arraycopy(reqPkt, 12, out, 16, 4)
        buf.putShort(10, computeChecksum(out, 0, ipHeaderLen).toShort())

        out[20] = reqPkt[reqIhl + 2]
        out[21] = reqPkt[reqIhl + 3]
        out[22] = reqPkt[reqIhl]
        out[23] = reqPkt[reqIhl + 1]
        buf.putShort(24, (udpHeaderLen + dnsPayload.size).toShort())
        buf.putShort(26, 0)

        System.arraycopy(dnsPayload, 0, out, ipHeaderLen + udpHeaderLen, dnsPayload.size)
        return out
    }

    private fun buildUdpIpv6Response(reqPkt: ByteArray, dnsPayload: ByteArray): ByteArray {
        val ipHeaderLen = 40
        val udpHeaderLen = 8
        val udpLen = udpHeaderLen + dnsPayload.size
        val totalLen = ipHeaderLen + udpLen
        val out = ByteArray(totalLen)
        val buf = ByteBuffer.wrap(out)

        out[0] = 0x60.toByte()
        out[1] = 0; out[2] = 0; out[3] = 0
        buf.putShort(4, udpLen.toShort())
        out[6] = 17.toByte() // Next Header = UDP
        out[7] = 64.toByte() // Hop Limit
        System.arraycopy(reqPkt, 24, out, 8, 16)  // src = req dst
        System.arraycopy(reqPkt, 8, out, 24, 16)  // dst = req src

        out[40] = reqPkt[42]
        out[41] = reqPkt[43]
        out[42] = reqPkt[40]
        out[43] = reqPkt[41]
        buf.putShort(44, udpLen.toShort())
        buf.putShort(46, 0)
        System.arraycopy(dnsPayload, 0, out, ipHeaderLen + udpHeaderLen, dnsPayload.size)

        val csum = computeIpv6UdpChecksum(out, ipHeaderLen, udpLen)
        buf.putShort(46, csum.toShort())
        return out
    }

    private fun computeChecksum(data: ByteArray, offset: Int, length: Int): Int {
        var sum = 0
        var i = offset
        while (i + 1 < offset + length) {
            val word = ((data[i].toInt() and 0xFF) shl 8) or (data[i + 1].toInt() and 0xFF)
            sum += word
            i += 2
        }
        if (i < offset + length) {
            sum += (data[i].toInt() and 0xFF) shl 8
        }
        while ((sum shr 16) != 0) {
            sum = (sum and 0xFFFF) + (sum shr 16)
        }
        return sum.inv() and 0xFFFF
    }

    private fun computeIpv6UdpChecksum(pkt: ByteArray, udpOffset: Int, udpLen: Int): Int {
        var sum = 0
        // Pseudo-header: src (8..23) + dst (24..39)
        var i = 8
        while (i < 40) {
            sum += ((pkt[i].toInt() and 0xFF) shl 8) or (pkt[i + 1].toInt() and 0xFF)
            i += 2
        }
        // Upper-layer packet length (32-bit) + Next Header (17)
        sum += (udpLen ushr 16) and 0xFFFF
        sum += udpLen and 0xFFFF
        sum += 17

        // UDP header + payload
        var j = udpOffset
        val end = udpOffset + udpLen
        while (j + 1 < end) {
            sum += ((pkt[j].toInt() and 0xFF) shl 8) or (pkt[j + 1].toInt() and 0xFF)
            j += 2
        }
        if (j < end) {
            sum += (pkt[j].toInt() and 0xFF) shl 8
        }

        while ((sum shr 16) != 0) {
            sum = (sum and 0xFFFF) + (sum shr 16)
        }
        val res = sum.inv() and 0xFFFF
        return if (res == 0) 0xFFFF else res
    }

    private fun buildNotification(text: String): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Proteção Cartada Final",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
            return Notification.Builder(this, CHANNEL_ID)
                .setContentTitle("Cartada Final")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setOngoing(true)
                .build()
        }
        @Suppress("DEPRECATION")
        return Notification.Builder(this)
            .setContentTitle("Cartada Final")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .build()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        if (ShieldPrefs.isArmed(this) && LicenseGuard.canRunProtection(this)) {
            ShieldWatchdogReceiver.scheduleQuickRestart(applicationContext)
            try {
                val restartIntent = Intent(applicationContext, CasinoVpnService::class.java).apply {
                    action = ACTION_START
                }
                startForegroundService(restartIntent)
            } catch (_: Exception) {}
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onRevoke() {
        if (ShieldPrefs.isArmed(this)) {
            notifyTamperServerAsync("Tentativa de desligar a VPN de proteção no celular")
            val panicIntent = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("OPEN_PANIC", true)
                putExtra("FROM_VISUAL_BLOCK", true)
                putExtra("FROM_TAMPER_BLOCK", true)
            }
            try { startActivity(panicIntent) } catch (_: Exception) {}
        }
        stopVpn()
        super.onRevoke()
    }

    private fun notifyTamperServerAsync(reason: String) {
        val serverUrl = ShieldPrefs.getServerUrl(this)
        val profileId = ShieldPrefs.getProfileId(this)
        if (serverUrl.isBlank()) return
        Thread {
            try {
                val url = URL("${serverUrl.trimEnd('/')}/api/tamper-alert")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 4000
                    readTimeout = 4000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("X-Escudo-Profile", profileId)
                }
                val safeReason = reason.replace("\"", "")
                val body = """{"platform":"android","source":"android-vpn-revoke","reason":"$safeReason"}"""
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {}
        }.start()
    }

    override fun onDestroy() {
        stopVpn()
        super.onDestroy()
    }
}
