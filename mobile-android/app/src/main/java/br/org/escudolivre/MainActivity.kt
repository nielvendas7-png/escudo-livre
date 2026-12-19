package br.org.escudolivre

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.pm.PackageInfoCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Aplicativo nativo em tela cheia do Escudo Livre (Android).
 * Carrega a interface diretamente de dentro do APK via WebViewAssetLoader
 * (sem barra de navegador, funciona mesmo offline) e expõe a ponte nativa
 * EscudoAndroid para permissões do aparelho, VPN local, anti-sabotagem e alerta WhatsApp.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val APP_ASSETS_HOST = "appassets.androidplatform.net"
        private const val APP_START_URL = "https://$APP_ASSETS_HOST/index.html"
        val isInForeground = AtomicBoolean(false)
    }

    private lateinit var webView: WebView
    private var pageLoaded = false
    private var pendingOpenPanic = false
    private var pendingStartVisualAfterNotif = false
    private var guidedActivationActive = false
    private var waitingForSettingsReturn = false
    private var notifPromptAttemptedInChain = false
    private var vpnPromptAttemptedInChain = false
    private var overlayPromptAttemptedInChain = false
    private var visualPromptAttemptedInChain = false

    private val vpnPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            startShieldVpn()
            if (guidedActivationActive) {
                continueGuidedActivation()
            }
        } else {
            guidedActivationActive = false
            Toast.makeText(this, "Permissão VPN necessária para bloquear os cassinos.", Toast.LENGTH_LONG).show()
        }
        notifyWebResume()
    }

    private val screenCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val data = result.data
        guidedActivationActive = false
        if (result.resultCode == Activity.RESULT_OK && data != null) {
            val svcIntent = Intent(this, VisualSentinelService::class.java).apply {
                action = VisualSentinelService.ACTION_START
                putExtra(VisualSentinelService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(VisualSentinelService.EXTRA_RESULT_DATA, data)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(svcIntent)
            } else {
                startService(svcIntent)
            }
            Toast.makeText(this, "Sentinela Visual ativado (100% offline).", Toast.LENGTH_SHORT).show()
        } else {
            Toast.makeText(this, "Captura necessária para detectar links disfarçados.", Toast.LENGTH_LONG).show()
        }
        notifyWebResume()
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        if (guidedActivationActive) {
            continueGuidedActivation()
        } else if (pendingStartVisualAfterNotif) {
            pendingStartVisualAfterNotif = false
            launchScreenCapturePrompt()
        } else {
            requestVpnAndStart()
        }
        notifyWebResume()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        Thread { CasinoDetector.ensureLoaded(applicationContext) }.start()
        LicenseGuard.syncWithServerAsync(applicationContext) { st ->
            if (!st.allowed) stopProtectedServices()
            notifyWebResume()
        }

        window.statusBarColor = Color.parseColor("#146C5E")

        // Se ja esta armado e dentro da licenca/teste, garante que a VPN e o watchdog estejam ligados automaticamente
        if (ShieldPrefs.isArmed(this) && LicenseGuard.canRunProtection(this)) {
            ShieldWatchdogReceiver.schedule(applicationContext)
            if (!CasinoVpnService.isRunning.get() && VpnService.prepare(this) == null) {
                startShieldVpn()
            }
        }

        if (intent?.getBooleanExtra("OPEN_PANIC", false) == true) {
            pendingOpenPanic = true
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_ASSETS_HOST)
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#EEF2EF"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
            addJavascriptInterface(EscudoAndroidBridge(), "EscudoAndroid")
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return if (request.url.host == APP_ASSETS_HOST) {
                        assetLoader.shouldInterceptRequest(request.url)
                    } else {
                        super.shouldInterceptRequest(view, request)
                    }
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri = request.url ?: return false
                    if (uri.scheme == "tel") {
                        startActivity(Intent(Intent.ACTION_DIAL, uri))
                        return true
                    }
                    if (uri.host != APP_ASSETS_HOST) {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                        return true
                    }
                    return false
                }

                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    pageLoaded = true
                    notifyWebResume()
                    if (pendingOpenPanic) {
                        pendingOpenPanic = false
                        openPanicInWebView()
                    }
                }
            }
        }

        setContentView(webView)
        webView.loadUrl(APP_START_URL)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    // Mantem o app ativo em segundo plano em vez de encerrar
                    moveTaskToBack(true)
                }
            }
        })
    }

    override fun onResume() {
        super.onResume()
        isInForeground.set(true)
        VisualSentinelService.clearOverlayIfAny()
        if (LicenseGuard.canRunProtection(this)) {
            if (ShieldPrefs.isArmed(this) && !CasinoVpnService.isRunning.get() && VpnService.prepare(this) == null) {
                startShieldVpn()
            }
        } else {
            stopProtectedServices()
        }
        LicenseGuard.syncWithServerAsync(applicationContext) { st ->
            if (!st.allowed) stopProtectedServices()
            notifyWebResume()
        }
        if (guidedActivationActive && waitingForSettingsReturn) {
            waitingForSettingsReturn = false
            if (overlayPromptAttemptedInChain && !Settings.canDrawOverlays(this)) {
                Toast.makeText(
                    this,
                    "Apareceu 'Configuração restrita'? Toque em 'Desbloquear no Android' → 3 pontinhos (⋮) → Permitir configurações restritas.",
                    Toast.LENGTH_LONG
                ).show()
            }
            continueGuidedActivation()
        }
        notifyWebResume()
    }

    override fun onPause() {
        isInForeground.set(false)
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra("OPEN_PANIC", false)) {
            if (!intent.getBooleanExtra("FROM_VISUAL_BLOCK", false)) {
                sendPanicAlertToServerAsync()
            }
            val fromTamper = intent.getBooleanExtra("FROM_TAMPER_BLOCK", false)
            val blockedDomain = intent.getStringExtra("BLOCKED_DOMAIN")
            if (fromTamper) {
                Toast.makeText(
                    this,
                    "🔒 Desinstalação bloqueada pelo PIN do Guardião. Alerta enviado ao familiar.",
                    Toast.LENGTH_LONG
                ).show()
            } else if (!blockedDomain.isNullOrBlank()) {
                Toast.makeText(
                    this,
                    "Site bloqueado e salvo no banco: $blockedDomain",
                    Toast.LENGTH_LONG
                ).show()
            }
            if (pageLoaded) {
                openPanicInWebView()
            } else {
                pendingOpenPanic = true
            }
        }
    }

    private fun openPanicInWebView() {
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript("window.openEscudoSos && window.openEscudoSos(true);", null)
            }
        }
    }

    private fun notifyWebResume() {
        runOnUiThread {
            if (pageLoaded && ::webView.isInitialized) {
                webView.evaluateJavascript("window.onEscudoNativeResume && window.onEscudoNativeResume();", null)
            }
        }
    }

    private fun isNotificationsGranted(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    private fun isBatteryUnrestricted(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return pm.isIgnoringBatteryOptimizations(packageName)
    }

    private fun requestBatteryOptimizationExemption() {
        try {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        } catch (_: Exception) {
            try {
                startActivity(Intent(Settings.ACTION_SETTINGS))
            } catch (_: Exception) {}
        }
    }

    private fun beginGuidedActivation() {
        if (!LicenseGuard.canRunProtection(this)) {
            Toast.makeText(this, "Seu teste de 7 dias terminou. Insira sua chave de reativação.", Toast.LENGTH_LONG).show()
            notifyWebResume()
            return
        }
        guidedActivationActive = true
        waitingForSettingsReturn = false
        notifPromptAttemptedInChain = false
        vpnPromptAttemptedInChain = false
        overlayPromptAttemptedInChain = false
        visualPromptAttemptedInChain = false
        continueGuidedActivation()
    }

    private fun continueGuidedActivation() {
        if (!guidedActivationActive || !LicenseGuard.canRunProtection(this)) {
            guidedActivationActive = false
            waitingForSettingsReturn = false
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !isNotificationsGranted() && !notifPromptAttemptedInChain) {
            notifPromptAttemptedInChain = true
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        if (!CasinoVpnService.isRunning.get()) {
            val vpnIntent = VpnService.prepare(this)
            if (vpnIntent == null) {
                startShieldVpn()
            } else if (!vpnPromptAttemptedInChain) {
                vpnPromptAttemptedInChain = true
                vpnPermissionLauncher.launch(vpnIntent)
                return
            }
        }
        if (!Settings.canDrawOverlays(this) && !overlayPromptAttemptedInChain) {
            overlayPromptAttemptedInChain = true
            waitingForSettingsReturn = true
            Toast.makeText(
                this,
                "Ative 'Permitir sobreposição' e volte para o app",
                Toast.LENGTH_LONG
            ).show()
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            )
            startActivity(intent)
            return
        }
        if (!VisualSentinelService.isRunning.get() && !visualPromptAttemptedInChain) {
            visualPromptAttemptedInChain = true
            Toast.makeText(
                this,
                "Confirme o Sentinela Visual para bloquear sites disfarçados e exclusão",
                Toast.LENGTH_LONG
            ).show()
            launchScreenCapturePrompt()
            return
        }
        guidedActivationActive = false
        waitingForSettingsReturn = false
        Toast.makeText(this, "Proteção completa do Cartada Final ativada!", Toast.LENGTH_SHORT).show()
        notifyWebResume()
    }

    private fun requestNotificationThenVpn() {
        if (!LicenseGuard.canRunProtection(this)) {
            Toast.makeText(this, "Seu teste de 7 dias terminou. Insira sua chave de reativação.", Toast.LENGTH_LONG).show()
            notifyWebResume()
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !isNotificationsGranted()) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            requestVpnAndStart()
        }
    }

    private fun requestVpnAndStart() {
        val intent = VpnService.prepare(this)
        if (intent != null) {
            vpnPermissionLauncher.launch(intent)
        } else {
            startShieldVpn()
        }
    }

    private fun startShieldVpn() {
        val intent = Intent(this, CasinoVpnService::class.java).apply {
            action = CasinoVpnService.ACTION_START
        }
        startForegroundService(intent)
        notifyWebResume()
    }

    private fun sendPanicAlertToServerAsync() {
        val serverUrl = ShieldPrefs.getServerUrl(this)
        val profileId = ShieldPrefs.getProfileId(this)
        if (serverUrl.isBlank()) return
        Thread {
            try {
                val url = URL("${serverUrl.trimEnd('/')}/api/panic-alert")
                val conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 5000
                    readTimeout = 5000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("X-Escudo-Profile", profileId)
                }
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write("{}") }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {}
        }.start()
    }

    private fun requestNotificationThenVisual() {
        if (!LicenseGuard.canRunProtection(this)) {
            Toast.makeText(this, "Seu teste de 7 dias terminou. Insira sua chave de reativação.", Toast.LENGTH_LONG).show()
            notifyWebResume()
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !isNotificationsGranted()) {
            pendingStartVisualAfterNotif = true
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            launchScreenCapturePrompt()
        }
    }

    private fun stopProtectedServices() {
        runOnUiThread {
            try {
                startService(Intent(this, CasinoVpnService::class.java).apply { action = CasinoVpnService.ACTION_STOP })
            } catch (_: Exception) {}
            try {
                startService(Intent(this, VisualSentinelService::class.java).apply { action = VisualSentinelService.ACTION_STOP })
            } catch (_: Exception) {}
        }
    }

    private fun launchScreenCapturePrompt() {
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val captureIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            mpm.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
        } else {
            mpm.createScreenCaptureIntent()
        }
        screenCaptureLauncher.launch(captureIntent)
    }

    private fun getInstalledVersionInfo(): Pair<String, Long> {
        return try {
            val pi = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            (pi.versionName ?: "1.8.0") to PackageInfoCompat.getLongVersionCode(pi)
        } catch (_: Exception) {
            "1.8.0" to 14L
        }
    }

    private fun emitUpdateProgress(stage: String, percent: Int, message: String) {
        val payload = JSONObject().apply {
            put("stage", stage)
            put("percent", percent)
            put("message", message)
        }.toString()
        runOnUiThread {
            if (pageLoaded && ::webView.isInitialized) {
                webView.evaluateJavascript("window.onEscudoUpdateProgress && window.onEscudoUpdateProgress($payload);", null)
            }
        }
    }

    private fun resolveGithubLatestApkUrl(): String? {
        return try {
            val c = (URL("https://api.github.com/repos/nielvendas7-png/escudo-livre/releases/latest").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("User-Agent", "EscudoLivre-Android/1.8")
            }
            if (c.responseCode != 200) {
                c.disconnect()
                return null
            }
            val text = c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            c.disconnect()
            val assets = JSONObject(text).optJSONArray("assets") ?: return null
            for (i in 0 until assets.length()) {
                val a = assets.optJSONObject(i) ?: continue
                val name = a.optString("name", "")
                val dl = a.optString("browser_download_url", "")
                if (name.endsWith(".apk", ignoreCase = true) && dl.startsWith("https://github.com/nielvendas7-png/escudo-livre/")) {
                    return dl
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun startApkUpdateDownload(rawUrl: String) {
        val cleanUrl = rawUrl.trim()
        if (!cleanUrl.startsWith("https://github.com/nielvendas7-png/escudo-livre/") &&
            !cleanUrl.startsWith("https://cartada-final.onrender.com/")
        ) {
            emitUpdateProgress("error", 0, "Endereço de atualização não autorizado.")
            return
        }
        emitUpdateProgress("downloading", 35, "Buscando última versão oficial...")
        Thread {
            val targetUrl = resolveGithubLatestApkUrl() ?: cleanUrl
            emitUpdateProgress("ready", 100, "Abrindo download da atualização (mantém seu PIN e dados)...")
            runOnUiThread {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)))
                } catch (e: Exception) {
                    emitUpdateProgress("error", 0, "Não foi possível abrir o navegador: ${e.message}")
                }
            }
        }.start()
    }

    inner class EscudoAndroidBridge {

        @JavascriptInterface
        fun isNativeApp(): Boolean = true

        @JavascriptInterface
        fun getStatusJson(): String {
            val (verName, verCode) = getInstalledVersionInfo()
            return JSONObject().apply {
                put("appVersionName", verName)
                put("appVersionCode", verCode)
                put("armed", ShieldPrefs.isArmed(this@MainActivity))
                put("vpnRunning", CasinoVpnService.isRunning.get())
                put("vpnPrepared", VpnService.prepare(this@MainActivity) == null)
                put("visualSentinelActive", VisualSentinelService.isRunning.get())
                put("visualScansCount", VisualSentinelService.scansCount.get())
                put("lastVisualScore", VisualSentinelService.lastScanScore.get())
                put("lastVisualStatus", VisualSentinelService.lastScanSummary)
                put("overlayGranted", Settings.canDrawOverlays(this@MainActivity))
                put("batteryUnrestricted", isBatteryUnrestricted())
                put("megaBlocklistCount", CasinoDetector.getMegaCount())
                put("learnedDomainsCount", ShieldPrefs.getLearnedDomains(this@MainActivity).size)
                put("notificationsGranted", isNotificationsGranted())
                put("serverUrl", ShieldPrefs.getServerUrl(this@MainActivity))
                put("profileId", ShieldPrefs.getProfileId(this@MainActivity))
                put("developer", LicenseGuard.DEVELOPER_NAME)
                put("license", LicenseGuard.toJson(LicenseGuard.evaluateLocal(this@MainActivity)))
            }.toString()
        }

        @JavascriptInterface
        fun activateLicenseKey(code: String) {
            LicenseGuard.activateKeyOnline(this@MainActivity, code) { ok, msg, st ->
                val payload = JSONObject().apply {
                    put("ok", ok)
                    put("message", msg)
                    put("license", LicenseGuard.toJson(st))
                }.toString()
                runOnUiThread {
                    if (pageLoaded && ::webView.isInitialized) {
                        webView.evaluateJavascript("window.onEscudoLicenseResult && window.onEscudoLicenseResult($payload);", null)
                    }
                    notifyWebResume()
                }
            }
        }

        @JavascriptInterface
        fun openWhatsappForKey() {
            runOnUiThread {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(LicenseGuard.getWhatsappUrl(this@MainActivity)))
                startActivity(intent)
            }
        }

        @JavascriptInterface
        fun saveServerConfig(serverUrl: String, profileId: String) {
            ShieldPrefs.setSyncConfig(this@MainActivity, serverUrl, profileId)
            notifyWebResume()
        }

        @JavascriptInterface
        fun armWithPin(pin: String): Boolean {
            val cleanPin = pin.trim()
            if (cleanPin.length < 4) return false
            ShieldPrefs.armWithGuardianPin(this@MainActivity, cleanPin)
            ShieldWatchdogReceiver.schedule(applicationContext)
            runOnUiThread {
                beginGuidedActivation()
                notifyWebResume()
            }
            return true
        }

        @JavascriptInterface
        fun startGuidedActivation() {
            runOnUiThread { beginGuidedActivation() }
        }

        @JavascriptInterface
        fun requestBatteryExemption() {
            runOnUiThread { requestBatteryOptimizationExemption() }
        }

        @JavascriptInterface
        fun openAppDetailsSettings() {
            runOnUiThread {
                Toast.makeText(
                    this@MainActivity,
                    "Toque nos 3 pontinhos (⋮) lá em cima → 'Permitir configurações restritas', depois volte.",
                    Toast.LENGTH_LONG
                ).show()
                try {
                    val intent = Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:$packageName")
                    )
                    startActivity(intent)
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Settings.ACTION_SETTINGS))
                    } catch (_: Exception) {}
                }
            }
        }

        @JavascriptInterface
        fun openPrivateDnsSettings() {
            runOnUiThread {
                Toast.makeText(
                    this@MainActivity,
                    "Abra 'DNS privado' e deixe em 'Desativado' para a VPN bloquear 100% dos sites.",
                    Toast.LENGTH_LONG
                ).show()
                try {
                    startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS))
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Settings.ACTION_SETTINGS))
                    } catch (_: Exception) {}
                }
            }
        }

        @JavascriptInterface
        fun downloadAndInstallUpdate(apkUrl: String) {
            startApkUpdateDownload(apkUrl)
        }

        @JavascriptInterface
        fun verifyAndDisarm(pin: String): Boolean {
            val ok = ShieldPrefs.verifyGuardianPin(this@MainActivity, pin.trim())
            if (ok) {
                ShieldPrefs.disarm(this@MainActivity)
                ShieldWatchdogReceiver.cancel(applicationContext)
                runOnUiThread {
                    val stopVpnIntent = Intent(this@MainActivity, CasinoVpnService::class.java).apply {
                        action = CasinoVpnService.ACTION_STOP
                    }
                    startService(stopVpnIntent)
                    val stopVisualIntent = Intent(this@MainActivity, VisualSentinelService::class.java).apply {
                        action = VisualSentinelService.ACTION_STOP
                    }
                    startService(stopVisualIntent)
                    Toast.makeText(this@MainActivity, "Proteção pausada pelo Guardião.", Toast.LENGTH_SHORT).show()
                    notifyWebResume()
                }
            }
            return ok
        }

        @JavascriptInterface
        fun requestVpnPermission() {
            runOnUiThread { requestNotificationThenVpn() }
        }

        @JavascriptInterface
        fun requestVisualSentinel() {
            runOnUiThread { requestNotificationThenVisual() }
        }

        @JavascriptInterface
        fun requestOverlayPermission() {
            runOnUiThread {
                Toast.makeText(
                    this@MainActivity,
                    "Ative 'Permitir sobreposição a outros apps' para o Cartada Final fechar sites de aposta na hora.",
                    Toast.LENGTH_LONG
                ).show()
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                )
                startActivity(intent)
            }
        }

        @JavascriptInterface
        fun openVpnSettings() {
            runOnUiThread {
                Toast.makeText(
                    this@MainActivity,
                    "Toque na engrenagem de Cartada Final e ative 'VPN sempre ativa'.",
                    Toast.LENGTH_LONG
                ).show()
                startActivity(Intent(Settings.ACTION_VPN_SETTINGS))
            }
        }

        @JavascriptInterface
        fun dialPhone(number: String) {
            val clean = number.replace(Regex("[^0-9+]"), "")
            if (clean.isNotEmpty()) {
                runOnUiThread {
                    startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$clean")))
                }
            }
        }

        @JavascriptInterface
        fun getLocalStateJson(): String = ShieldPrefs.getLocalAppState(this@MainActivity)

        @JavascriptInterface
        fun saveLocalStateJson(json: String) {
            ShieldPrefs.saveLocalAppState(this@MainActivity, json)
        }
    }
}
