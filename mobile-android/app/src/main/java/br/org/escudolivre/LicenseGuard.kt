package br.org.escudolivre

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.math.max

/**
 * Cofre de Seguranca de Chave Cakto e Bloqueio Remoto Anti-Reembolso.
 * A cartada Final das BETS.
 *
 * Camadas de protecao:
 * 1) Hardware ID persistente do aparelho (ANDROID_ID + SHA-256) vinculado ao servidor;
 * 2) Assinatura criptografica HMAC-SHA256 no cofre local contra edicao de preferencias;
 * 3) Revalidacao online continua contra o Painel ADM / Webhook Cakto:
 *    se a chave for pausada por reembolso, o app bloqueia e desliga a protecao imediatamente.
 */
object LicenseGuard {

    const val DEVELOPER_NAME = "A cartada Final das BETS"
    const val SUPPORT_WHATSAPP = "5537991377565"

    private const val PREF_VAULT = "escudo_dm_license_vault"
    private const val K_FIRST_SEEN = "v_fs"
    private const val K_MAX_WALL = "v_mw"
    private const val K_LAST_ELAPSED = "v_le"
    private const val K_ACCUM_UPTIME = "v_au"
    private const val K_SERVER_EXPIRES = "v_se"
    private const val K_LICENSE_CODE = "v_lc"
    private const val K_TAMPERED = "v_tp"
    private const val K_REVOKED = "v_rv"
    private const val K_REVOKED_REASON = "v_rr"
    private const val K_MAC = "v_mac"

    private val vaultLock = Any()

    data class LicenseState(
        val allowed: Boolean,
        val status: String, // "licensed", "activation_required", "revoked", "tampered"
        val revoked: Boolean,
        val revokedReason: String,
        val daysLeft: Int,
        val hoursLeft: Int,
        val expiresAtMs: Long,
        val deviceId: String,
        val shortDeviceId: String,
        val licensedCode: String,
        val whatsappUrl: String,
        val message: String
    )

    private fun sha256Hex(input: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
        return bytes.joinToString("") { "%02x".format(it) }
    }

    @SuppressLint("HardwareIds")
    fun getHardwareDeviceId(context: Context): String {
        val androidId = try {
            Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) ?: ""
        } catch (_: Exception) {
            ""
        }
        val raw = if (androidId.isNotBlank() && androidId != "9774d56d682e549c") {
            androidId
        } else {
            "${Build.BOARD}|${Build.BRAND}|${Build.DEVICE}|${Build.MODEL}"
        }
        return "and-" + sha256Hex("escudo-dm:$raw").take(24)
    }

    fun getWhatsappUrl(context: Context): String {
        val devId = getHardwareDeviceId(context)
        val shortId = devId.takeLast(8).uppercase()
        val msg = "Olá A cartada Final das BETS! Preciso de ajuda com minha chave de ativação do Cartada Final. ID do aparelho: $shortId"
        val enc = try {
            URLEncoder.encode(msg, "UTF-8")
        } catch (_: Exception) {
            Uri.encode(msg)
        }
        return "https://wa.me/$SUPPORT_WHATSAPP?text=$enc"
    }

    private fun computeVaultMac(
        deviceId: String,
        firstSeenMs: Long,
        maxWallMs: Long,
        accumUptimeMs: Long,
        serverExpiresMs: Long,
        licenseCode: String,
        tampered: Boolean,
        revoked: Boolean
    ): String {
        val secret = "dm-2026-escudo-vault:$deviceId:v2"
        val payload = "$firstSeenMs|$maxWallMs|$accumUptimeMs|$serverExpiresMs|$licenseCode|${if (tampered) 1 else 0}|${if (revoked) 1 else 0}"
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        val digest = mac.doFinal(payload.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun evaluateLocal(context: Context): LicenseState {
        synchronized(vaultLock) {
            val appCtx = context.applicationContext
            val deviceId = getHardwareDeviceId(appCtx)
            val shortDeviceId = deviceId.takeLast(8).uppercase()
            val waUrl = getWhatsappUrl(appCtx)
            val prefs = appCtx.getSharedPreferences(PREF_VAULT, Context.MODE_PRIVATE)

            val nowWall = System.currentTimeMillis()
            val elapsedNow = SystemClock.elapsedRealtime()

            var firstSeenMs = prefs.getLong(K_FIRST_SEEN, 0L)
            var maxWallMs = prefs.getLong(K_MAX_WALL, 0L)
            var lastElapsedMs = prefs.getLong(K_LAST_ELAPSED, 0L)
            var accumUptimeMs = prefs.getLong(K_ACCUM_UPTIME, 0L)
            val serverExpiresMs = prefs.getLong(K_SERVER_EXPIRES, 0L)
            val licenseCode = prefs.getString(K_LICENSE_CODE, "") ?: ""
            var tampered = prefs.getBoolean(K_TAMPERED, false)
            val revoked = prefs.getBoolean(K_REVOKED, false)
            val revokedReason = prefs.getString(K_REVOKED_REASON, "") ?: ""
            val savedMac = prefs.getString(K_MAC, "") ?: ""

            if (firstSeenMs <= 0L) {
                firstSeenMs = nowWall
                maxWallMs = nowWall
                lastElapsedMs = elapsedNow
                accumUptimeMs = 0L
                tampered = false
            } else {
                val expectedMac = computeVaultMac(
                    deviceId,
                    firstSeenMs,
                    maxWallMs,
                    accumUptimeMs,
                    serverExpiresMs,
                    licenseCode,
                    tampered,
                    revoked
                )
                if (savedMac.isNotBlank() && savedMac != expectedMac && licenseCode.isNotBlank()) {
                    tampered = true
                }
                maxWallMs = max(maxWallMs, nowWall)
                if (elapsedNow >= lastElapsedMs && lastElapsedMs > 0L) {
                    accumUptimeMs += (elapsedNow - lastElapsedMs)
                }
                lastElapsedMs = elapsedNow
            }

            val updatedMac = computeVaultMac(
                deviceId,
                firstSeenMs,
                maxWallMs,
                accumUptimeMs,
                serverExpiresMs,
                licenseCode,
                tampered,
                revoked
            )
            prefs.edit()
                .putLong(K_FIRST_SEEN, firstSeenMs)
                .putLong(K_MAX_WALL, maxWallMs)
                .putLong(K_LAST_ELAPSED, lastElapsedMs)
                .putLong(K_ACCUM_UPTIME, accumUptimeMs)
                .putLong(K_SERVER_EXPIRES, serverExpiresMs)
                .putString(K_LICENSE_CODE, licenseCode)
                .putBoolean(K_TAMPERED, tampered)
                .putBoolean(K_REVOKED, revoked)
                .putString(K_REVOKED_REASON, revokedReason)
                .putString(K_MAC, updatedMac)
                .apply()

            if (revoked) {
                val reason = revokedReason.ifBlank { "Chave pausada no painel administrativo (reembolso Cakto)." }
                return LicenseState(
                    allowed = false,
                    status = "revoked",
                    revoked = true,
                    revokedReason = reason,
                    daysLeft = 0,
                    hoursLeft = 0,
                    expiresAtMs = 0L,
                    deviceId = deviceId,
                    shortDeviceId = shortDeviceId,
                    licensedCode = "",
                    whatsappUrl = waUrl,
                    message = "Acesso pausado: $reason"
                )
            }

            if (licenseCode.isNotBlank() && !tampered) {
                return LicenseState(
                    allowed = true,
                    status = "licensed",
                    revoked = false,
                    revokedReason = "",
                    daysLeft = 9999,
                    hoursLeft = 9999,
                    expiresAtMs = 0L,
                    deviceId = deviceId,
                    shortDeviceId = shortDeviceId,
                    licensedCode = licenseCode,
                    whatsappUrl = waUrl,
                    message = "Acesso ativo ($licenseCode)"
                )
            }

            if (tampered) {
                return LicenseState(
                    allowed = false,
                    status = "tampered",
                    revoked = false,
                    revokedReason = "",
                    daysLeft = 0,
                    hoursLeft = 0,
                    expiresAtMs = 0L,
                    deviceId = deviceId,
                    shortDeviceId = shortDeviceId,
                    licensedCode = "",
                    whatsappUrl = waUrl,
                    message = "Verificação de segurança acionada. Insira sua chave ESCUDO-XXXX-XXXX."
                )
            }

            return LicenseState(
                allowed = false,
                status = "activation_required",
                revoked = false,
                revokedReason = "",
                daysLeft = 0,
                hoursLeft = 0,
                expiresAtMs = 0L,
                deviceId = deviceId,
                shortDeviceId = shortDeviceId,
                licensedCode = "",
                whatsappUrl = waUrl,
                message = "Digite a chave ESCUDO-XXXX-XXXX entregue após sua compra na Cakto."
            )
        }
    }

    fun canRunProtection(context: Context): Boolean = evaluateLocal(context).allowed

    fun toJson(state: LicenseState): JSONObject {
        return JSONObject().apply {
            put("allowed", state.allowed)
            put("status", state.status)
            put("revoked", state.revoked)
            put("revokedReason", state.revokedReason)
            put("daysLeft", state.daysLeft)
            put("hoursLeft", state.hoursLeft)
            put("expiresAtMs", state.expiresAtMs)
            put("deviceId", state.deviceId)
            put("shortDeviceId", state.shortDeviceId)
            put("licenseCode", state.licensedCode)
            put("whatsappUrl", state.whatsappUrl)
            put("message", state.message)
            put("developer", DEVELOPER_NAME)
        }
    }

    fun syncWithServerAsync(context: Context, onDone: ((LicenseState) -> Unit)? = null) {
        val appCtx = context.applicationContext
        val serverUrl = ShieldPrefs.getServerUrl(appCtx).trimEnd('/')
        if (serverUrl.isBlank()) return

        Thread {
            try {
                val cur = evaluateLocal(appCtx)
                val url = URL("$serverUrl/api/trial/check")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 5000
                    readTimeout = 5000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("X-Escudo-Profile", ShieldPrefs.getProfileId(appCtx))
                }
                val body = JSONObject().apply {
                    put("deviceId", cur.deviceId)
                    put("platform", "android")
                    put("clientTimeMs", System.currentTimeMillis())
                    put("licenseCode", cur.licensedCode)
                }.toString()
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
                if (conn.responseCode == 200) {
                    val txt = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { it.readText() }
                    val json = JSONObject(txt)
                    applyServerSync(appCtx, json)
                }
                conn.disconnect()
                onDone?.invoke(evaluateLocal(appCtx))
            } catch (_: Exception) {}
        }.start()
    }

    private fun applyServerSync(context: Context, json: JSONObject) {
        synchronized(vaultLock) {
            val appCtx = context.applicationContext
            val deviceId = getHardwareDeviceId(appCtx)
            val prefs = appCtx.getSharedPreferences(PREF_VAULT, Context.MODE_PRIVATE)

            val firstSeenMs = prefs.getLong(K_FIRST_SEEN, System.currentTimeMillis())
            val maxWallMs = max(prefs.getLong(K_MAX_WALL, 0L), System.currentTimeMillis())
            val lastElapsedMs = prefs.getLong(K_LAST_ELAPSED, SystemClock.elapsedRealtime())
            val accumUptimeMs = prefs.getLong(K_ACCUM_UPTIME, 0L)
            val serverExpiresMs = prefs.getLong(K_SERVER_EXPIRES, 0L)
            var licenseCode = prefs.getString(K_LICENSE_CODE, "") ?: ""
            var tampered = prefs.getBoolean(K_TAMPERED, false)
            var revoked = prefs.getBoolean(K_REVOKED, false)
            var revokedReason = prefs.getString(K_REVOKED_REASON, "") ?: ""

            val srvStatus = json.optString("status", "")
            val srvCode = json.optString("licenseCode", "")
            val srvAllowed = json.optBoolean("allowed", false)
            val srvRevoked = json.optBoolean("revoked", false)

            if (srvStatus == "licensed" && srvAllowed && srvCode.isNotBlank()) {
                licenseCode = srvCode
                tampered = false
                revoked = false
                revokedReason = ""
            } else if (srvStatus == "revoked" || srvRevoked) {
                // Chave pausada no ADM ou reembolsada na Cakto -> bloqueia o celular na hora!
                licenseCode = ""
                tampered = false
                revoked = true
                revokedReason = json.optString("revokedReason", "Pausada no painel ADM (reembolso Cakto)")
            } else if (srvStatus == "activation_required" && !srvAllowed) {
                licenseCode = ""
                revoked = false
                revokedReason = ""
            }

            val mac = computeVaultMac(
                deviceId,
                firstSeenMs,
                maxWallMs,
                accumUptimeMs,
                serverExpiresMs,
                licenseCode,
                tampered,
                revoked
            )
            prefs.edit()
                .putLong(K_FIRST_SEEN, firstSeenMs)
                .putLong(K_MAX_WALL, maxWallMs)
                .putLong(K_LAST_ELAPSED, lastElapsedMs)
                .putLong(K_ACCUM_UPTIME, accumUptimeMs)
                .putLong(K_SERVER_EXPIRES, serverExpiresMs)
                .putString(K_LICENSE_CODE, licenseCode)
                .putBoolean(K_TAMPERED, tampered)
                .putBoolean(K_REVOKED, revoked)
                .putString(K_REVOKED_REASON, revokedReason)
                .putString(K_MAC, mac)
                .apply()
        }
    }

    fun activateKeyOnline(context: Context, rawCode: String, onResult: (Boolean, String, LicenseState) -> Unit) {
        val appCtx = context.applicationContext
        val serverUrl = ShieldPrefs.getServerUrl(appCtx).trimEnd('/')
        val cleanCode = rawCode.trim().uppercase()
        if (cleanCode.isBlank()) {
            onResult(false, "Digite sua chave de ativação (ESCUDO-XXXX-XXXX).", evaluateLocal(appCtx))
            return
        }
        if (serverUrl.isBlank()) {
            onResult(false, "Configure o endereço do servidor antes de ativar a chave.", evaluateLocal(appCtx))
            return
        }

        Thread {
            try {
                val deviceId = getHardwareDeviceId(appCtx)
                val url = URL("$serverUrl/api/license/activate")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 7000
                    readTimeout = 7000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("X-Escudo-Profile", ShieldPrefs.getProfileId(appCtx))
                }
                val body = JSONObject().apply {
                    put("code", cleanCode)
                    put("deviceId", deviceId)
                    put("platform", "android")
                }.toString()
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
                val status = conn.responseCode
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                val txt = if (stream != null) BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() } else "{}"
                conn.disconnect()

                val json = try { JSONObject(txt) } catch (_: Exception) { JSONObject() }
                if (status in 200..299 && json.optBoolean("valid", false)) {
                    synchronized(vaultLock) {
                        val prefs = appCtx.getSharedPreferences(PREF_VAULT, Context.MODE_PRIVATE)
                        val firstSeenMs = prefs.getLong(K_FIRST_SEEN, System.currentTimeMillis())
                        val maxWallMs = max(prefs.getLong(K_MAX_WALL, 0L), System.currentTimeMillis())
                        val lastElapsedMs = SystemClock.elapsedRealtime()
                        val accumUptimeMs = prefs.getLong(K_ACCUM_UPTIME, 0L)
                        val serverExpiresMs = prefs.getLong(K_SERVER_EXPIRES, 0L)
                        val mac = computeVaultMac(deviceId, firstSeenMs, maxWallMs, accumUptimeMs, serverExpiresMs, cleanCode, false, false)
                        prefs.edit()
                            .putLong(K_FIRST_SEEN, firstSeenMs)
                            .putLong(K_MAX_WALL, maxWallMs)
                            .putLong(K_LAST_ELAPSED, lastElapsedMs)
                            .putLong(K_ACCUM_UPTIME, accumUptimeMs)
                            .putString(K_LICENSE_CODE, cleanCode)
                            .putBoolean(K_TAMPERED, false)
                            .putBoolean(K_REVOKED, false)
                            .putString(K_REVOKED_REASON, "")
                            .putString(K_MAC, mac)
                            .apply()
                    }
                    onResult(true, "Chave ativada com sucesso! Proteção liberada.", evaluateLocal(appCtx))
                } else {
                    val errMsg = json.optString("error", "Chave inválida, pausada ou já utilizada em outros aparelhos.")
                    onResult(false, errMsg, evaluateLocal(appCtx))
                }
            } catch (e: Exception) {
                onResult(false, "Sem conexão com o servidor para validar a chave. Verifique sua internet.", evaluateLocal(appCtx))
            }
        }.start()
    }
}
