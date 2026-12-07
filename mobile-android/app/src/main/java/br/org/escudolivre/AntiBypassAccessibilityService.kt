package br.org.escudolivre

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicLong

/**
 * Servico de Acessibilidade (ativado voluntariamente pelo usuario):
 * 1) Impede que o proprio usuario desligue a VPN, desative o administrador
 *    ou force a parada do Escudo Livre por impulso durante uma recaida.
 * 2) Monitora barras de endereco/busca em navegadores Android (inclusive abas anonimas)
 *    para bloquear cassinos clandestinos e buscas de apostas.
 */
class AntiBypassAccessibilityService : AccessibilityService() {

    private val lastAlertAt = AtomicLong(0L)

    private fun notifyServerAsync(target: String) {
        val now = System.currentTimeMillis()
        if (now - lastAlertAt.get() < 5 * 60 * 1000L) return
        lastAlertAt.set(now)

        val serverUrl = ShieldPrefs.getServerUrl(this)
        val profileId = ShieldPrefs.getProfileId(this)
        if (serverUrl.isBlank()) return

        Thread {
            try {
                val safeTarget = target.replace("\"", "").replace("\\", "").take(120)
                val url = URL("${serverUrl.trimEnd('/')}/api/blocked-attempt")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 4000
                    readTimeout = 4000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("X-Escudo-Profile", profileId)
                }
                val body = """{"domain":"$safeTarget","source":"android-acessibilidade","score":100}"""
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {}
        }.start()
    }

    private val browserPackages = setOf(
        "com.android.chrome",
        "com.chrome.beta",
        "com.microsoft.emmx",
        "com.brave.browser",
        "com.sec.android.app.sbrowser",
        "org.mozilla.firefox",
        "com.opera.browser"
    )

    private val settingsPackages = setOf(
        "com.android.settings",
        "com.miui.securitycenter",
        "com.samsung.android.lool"
    )

    private val searchGamblingRegex = Regex(
        "(jogo\\s*do\\s*tigr(inho|e)|tigrinho|fortune\\s*tiger|cassino\\s*(online|pix|pagando)|plataforma\\s*(nova\\s*)?pagando|betano|bet365|blaze|pixbet|aviator|pg\\s*soft)",
        RegexOption.IGNORE_CASE
    )

    private val safeHelpRegex = Regex(
        "(como\\s*parar|v[ií]cio|ludopatia|jogadores\\s*an[oô]nimos|cvv|ajuda|tratamento|escudo\\s*livre)",
        RegexOption.IGNORE_CASE
    )

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val armed = ShieldPrefs.isArmed(this) || CasinoVpnService.isRunning.get()
        if (!armed) return

        // Se a blindagem esta armada mas a VPN caiu/foi fechada, religa automaticamente em segundo plano
        if (ShieldPrefs.isArmed(this) && !CasinoVpnService.isRunning.get()) {
            try {
                if (android.net.VpnService.prepare(this) == null) {
                    val vpnIntent = Intent(this, CasinoVpnService::class.java).apply {
                        action = CasinoVpnService.ACTION_START
                    }
                    startForegroundService(vpnIntent)
                }
            } catch (_: Exception) {}
        }

        val pkg = event.packageName?.toString() ?: return
        val root = rootInActiveWindow ?: return

        try {
            // 1. Bloquear tentativas impulsivas nas Configuracoes do Android (desinstalar, VPN, acessibilidade, admin)
            if (pkg in settingsPackages) {
                val screenText = collectNodeText(root, maxChars = 1800).lowercase()
                val mentionsApp = screenText.contains("escudo livre") || screenText.contains("escudolivre")
                val dangerousAction = screenText.contains("desinstalar") ||
                    screenText.contains("forçar parada") ||
                    screenText.contains("uninstall") ||
                    screenText.contains("force stop") ||
                    screenText.contains("desativar") ||
                    screenText.contains("acessibilidade") ||
                    screenText.contains("vpn") ||
                    screenText.contains("dns privado") ||
                    screenText.contains("administrador do dispositivo")

                if (mentionsApp && dangerousAction) {
                    interveneNow()
                    return
                }
            }

            // 2. Monitorar URL / busca em navegadores (funciona inclusive em abas anonimas!)
            if (pkg in browserPackages) {
                val urlOrQuery = findUrlOrSearchText(root)
                if (!urlOrQuery.isNullOrBlank()) {
                    if (safeHelpRegex.containsMatchIn(urlOrQuery)) return
                    if (CasinoDetector.shouldBlockDomain(urlOrQuery) || searchGamblingRegex.containsMatchIn(urlOrQuery)) {
                        notifyServerAsync(urlOrQuery)
                        interveneNow()
                    }
                }
            }
        } finally {
            root.recycle()
        }
    }

    private fun interveneNow() {
        performGlobalAction(GLOBAL_ACTION_BACK)
        val intent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("OPEN_PANIC", true)
        }
        startActivity(intent)
    }

    private fun findUrlOrSearchText(root: AccessibilityNodeInfo): String? {
        val urlIds = listOf(
            "com.android.chrome:id/url_bar",
            "com.brave.browser:id/url_bar",
            "com.microsoft.emmx:id/url_bar",
            "com.sec.android.app.sbrowser:id/location_bar_edit_text",
            "org.mozilla.firefox:id/mozac_browser_toolbar_url_view"
        )
        for (viewId in urlIds) {
            val nodes = root.findAccessibilityNodeInfosByViewId(viewId)
            if (!nodes.isNullOrEmpty()) {
                val txt = nodes[0].text?.toString()
                nodes.forEach { it.recycle() }
                if (!txt.isNullOrBlank()) return txt
            }
        }
        return null
    }

    private fun collectNodeText(node: AccessibilityNodeInfo?, maxChars: Int, sb: StringBuilder = StringBuilder()): String {
        if (node == null || sb.length >= maxChars) return sb.toString()
        node.text?.let {
            sb.append(it).append(' ')
        }
        for (i in 0 until node.childCount) {
            if (sb.length >= maxChars) break
            val child = node.getChild(i)
            if (child != null) {
                collectNodeText(child, maxChars, sb)
                child.recycle()
            }
        }
        return sb.toString()
    }

    override fun onInterrupt() {}
}
