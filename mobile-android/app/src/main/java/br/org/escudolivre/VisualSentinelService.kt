package br.org.escudolivre

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.content.IntentCompat
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Sentinela Visual Android:
 * Captura frames em memoria RAM via MediaProjection com OnImageAvailableListener,
 * executa OCR 100% offline com ML Kit e, ao detectar cassinos/bets mesmo com links disfarcados:
 * 1) Extrai o dominio do topo (OCR) + historico DNS recente da VPN;
 * 2) Salva permanentemente no banco local do Android e no servidor PC/Render;
 * 3) Cobre o site imediatamente (SYSTEM_ALERT_WINDOW) e expulsa para a tela SOS.
 */
class VisualSentinelService : Service() {

    companion object {
        const val ACTION_START = "br.org.escudolivre.START_VISUAL_SENTINEL"
        const val ACTION_STOP = "br.org.escudolivre.STOP_VISUAL_SENTINEL"
        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_RESULT_DATA = "result_data"

        private const val TAG = "VisualSentinelService"
        private const val CHANNEL_FG_ID = "escudo_visual_fg"
        private const val CHANNEL_ALERT_ID = "escudo_visual_alert"
        private const val SCAN_INTERVAL_MS = 900L
        private const val MIN_SCAN_GAP_MS = 400L
        private const val TAMPER_COOLDOWN_MS = 1000L
        private const val INTERVENTION_COOLDOWN_MS = 2200L
        private const val SERVER_ALERT_COOLDOWN_MS = 60_000L

        val isRunning = AtomicBoolean(false)
        val scansCount = AtomicLong(0L)
        val lastScanScore = AtomicLong(0L)

        @Volatile
        var lastScanSummary: String = "Aguardando leitura"

        @Volatile
        private var activeInstance: VisualSentinelService? = null

        fun clearOverlayIfAny() {
            val svc = activeInstance ?: return
            svc.mainHandler.post { svc.removeOverlayView() }
        }
    }

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var workerThread: HandlerThread? = null
    private var workerHandler: Handler? = null
    private var recognizer: TextRecognizer? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeOverlayView: View? = null

    private var captureWidth = 720
    private var captureHeight = 1280

    private val analyzing = AtomicBoolean(false)
    private val stoppedIntentionally = AtomicBoolean(false)
    private val lastScanProcessedAt = AtomicLong(0L)
    private val lastInterventionAt = AtomicLong(0L)
    private val lastServerAlertAt = AtomicLong(0L)
    private val lastTamperAlertAt = AtomicLong(0L)
    private val reportedDomainsThisSession = ConcurrentHashMap.newKeySet<String>()

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            Log.i(TAG, "MediaProjection encerrada pelo sistema")
            if (ShieldPrefs.isArmed(applicationContext) && !stoppedIntentionally.get()) {
                val now = System.currentTimeMillis()
                if (now - lastTamperAlertAt.get() >= SERVER_ALERT_COOLDOWN_MS) {
                    lastTamperAlertAt.set(now)
                    notifyTamperServerAsync("Sentinela Visual foi encerrado ou interrompido no celular")
                }
            }
            stopSentinel()
        }
    }

    private val scanRunnable = object : Runnable {
        override fun run() {
            if (!isRunning.get()) return
            try {
                val reader = imageReader
                val now = System.currentTimeMillis()
                if (reader != null &&
                    !MainActivity.isInForeground.get() &&
                    now - lastScanProcessedAt.get() >= 900L &&
                    now - lastInterventionAt.get() >= TAMPER_COOLDOWN_MS
                ) {
                    onNewFrameAvailable(reader)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Falha no ciclo visual backup: ${e.message}")
                analyzing.set(false)
            } finally {
                if (isRunning.get()) {
                    workerHandler?.postDelayed(this, SCAN_INTERVAL_MS)
                }
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stoppedIntentionally.set(true)
            stopSentinel()
            return START_NOT_STICKY
        }

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val resultData = if (intent != null) {
            IntentCompat.getParcelableExtra(intent, EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            null
        }

        if (resultCode != Activity.RESULT_OK || resultData == null) {
            stopSelf()
            return START_NOT_STICKY
        }

        startSentinel(resultCode, resultData)
        return START_NOT_STICKY
    }

    private fun startSentinel(resultCode: Int, resultData: Intent) {
        if (!LicenseGuard.canRunProtection(this)) {
            stopSelf()
            return
        }
        if (isRunning.get()) {
            stopSentinelResourcesOnly()
        }

        stoppedIntentionally.set(false)
        activeInstance = this
        scansCount.set(0L)
        lastScanScore.set(0L)
        lastScanSummary = "Aguardando leitura"

        createChannels()
        val fgNotification = buildForegroundNotification("Proteção ativa contra sites e links disfarçados (100% offline)")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(1002, fgNotification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(1002, fgNotification)
        }

        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = try {
            mpm.getMediaProjection(resultCode, resultData)
        } catch (e: Exception) {
            Log.e(TAG, "Erro ao obter MediaProjection: ${e.message}")
            null
        }
        if (projection == null) {
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return
        }
        mediaProjection = projection

        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val (screenW, screenH, densityDpi) = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = wm.currentWindowMetrics.bounds
            Triple(
                bounds.width().coerceAtLeast(360),
                bounds.height().coerceAtLeast(640),
                resources.configuration.densityDpi.coerceAtLeast(160)
            )
        } else {
            val metrics = resources.displayMetrics
            Triple(
                metrics.widthPixels.coerceAtLeast(360),
                metrics.heightPixels.coerceAtLeast(640),
                metrics.densityDpi.coerceAtLeast(160)
            )
        }

        val scale = if (screenW > 720) 720f / screenW else 1f
        var w = (screenW * scale).toInt().coerceAtLeast(360)
        var h = (screenH * scale).toInt().coerceAtLeast(640)
        if (w % 2 != 0) w -= 1
        if (h % 2 != 0) h -= 1
        captureWidth = w
        captureHeight = h

        val thread = HandlerThread("EscudoVisualSentinel").apply { start() }
        workerThread = thread
        val handler = Handler(thread.looper)
        workerHandler = handler

        recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)

        // Android 14/15 exige registrar Callback ANTES do createVirtualDisplay
        projection.registerCallback(projectionCallback, handler)

        val reader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 3)
        reader.setOnImageAvailableListener({ r ->
            onNewFrameAvailable(r)
        }, handler)
        imageReader = reader

        virtualDisplay = projection.createVirtualDisplay(
            "EscudoVisualDisplay",
            captureWidth,
            captureHeight,
            densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            handler
        )

        isRunning.set(true)
        handler.postDelayed(scanRunnable, SCAN_INTERVAL_MS)
        Log.i(TAG, "Sentinela Visual iniciado (${captureWidth}x${captureHeight}, dpi=$densityDpi)")
    }

    private fun onNewFrameAvailable(reader: ImageReader) {
        val image = try {
            reader.acquireLatestImage()
        } catch (_: Exception) {
            null
        } ?: return

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val now = System.currentTimeMillis()
        if (!isRunning.get() ||
            MainActivity.isInForeground.get() ||
            !pm.isInteractive ||
            now - lastInterventionAt.get() < TAMPER_COOLDOWN_MS ||
            now - lastScanProcessedAt.get() < MIN_SCAN_GAP_MS ||
            !analyzing.compareAndSet(false, true)
        ) {
            try { image.close() } catch (_: Exception) {}
            return
        }

        lastScanProcessedAt.set(now)
        processAcquiredImage(image)
    }

    private fun processAcquiredImage(image: Image) {
        val textRec = recognizer
        if (textRec == null) {
            try { image.close() } catch (_: Exception) {}
            analyzing.set(false)
            return
        }

        var bitmap: Bitmap? = null
        try {
            val planes = image.planes
            if (planes.isEmpty()) {
                analyzing.set(false)
                return
            }
            val plane = planes[0]
            val buffer = plane.buffer
            val pixelStride = plane.pixelStride
            val rowStride = plane.rowStride
            val rowPadding = rowStride - pixelStride * captureWidth
            val paddedWidth = captureWidth + if (pixelStride > 0) rowPadding / pixelStride else 0

            val tempBmp = Bitmap.createBitmap(paddedWidth, captureHeight, Bitmap.Config.ARGB_8888)
            tempBmp.copyPixelsFromBuffer(buffer)
            bitmap = if (paddedWidth != captureWidth) {
                Bitmap.createBitmap(tempBmp, 0, 0, captureWidth, captureHeight).also {
                    tempBmp.recycle()
                }
            } else {
                tempBmp
            }
        } catch (e: Exception) {
            Log.w(TAG, "Erro ao converter frame: ${e.message}")
            bitmap?.recycle()
            analyzing.set(false)
            return
        } finally {
            try { image.close() } catch (_: Exception) {}
        }

        val inputBmp = bitmap ?: run {
            analyzing.set(false)
            return
        }

        val inputImage = InputImage.fromBitmap(inputBmp, 0)
        textRec.process(inputImage)
            .addOnSuccessListener { visionText ->
                val rawText = visionText.text
                val scanNum = scansCount.incrementAndGet()
                if (MainActivity.isInForeground.get()) return@addOnSuccessListener

                val isArmed = ShieldPrefs.isArmed(applicationContext)
                val overlayGranted = Settings.canDrawOverlays(applicationContext)
                val result = ScreenCasinoAnalyzer.analyze(rawText, isArmed, overlayGranted)
                lastScanScore.set(result.score.toLong())
                lastScanSummary = if (result.isTamperAttempt) {
                    "SABOTAGEM BLOQUEADA: protecao anti-desinstalacao"
                } else if (result.blocked) {
                    "BLOQUEADO (${result.score}/100): ${result.detectedDomain ?: "cassino"}"
                } else {
                    "Leitura #$scanNum · ${rawText.length} chars · risco ${result.score}/100"
                }

                if (result.blocked || scanNum == 1L || scanNum % 5L == 0L) {
                    val learned = ShieldPrefs.getLearnedDomains(applicationContext).size
                    updateForegroundNotification("Sentinela ativo · $scanNum telas analisadas · $learned link(s) salvo(s)")
                }

                if (scanNum % 50L == 0L && !LicenseGuard.canRunProtection(applicationContext)) {
                    stoppedIntentionally.set(true)
                    stopSentinel()
                    return@addOnSuccessListener
                }

                if (result.isTamperAttempt) {
                    val cur = System.currentTimeMillis()
                    if (cur - lastInterventionAt.get() >= TAMPER_COOLDOWN_MS) {
                        lastInterventionAt.set(cur)
                        handleTamperAttempt(result)
                    }
                } else if (result.blocked) {
                    val cur = System.currentTimeMillis()
                    if (cur - lastInterventionAt.get() >= INTERVENTION_COOLDOWN_MS) {
                        lastInterventionAt.set(cur)
                        handleCasinoDetected(result)
                    }
                }
            }
            .addOnFailureListener { e ->
                Log.w(TAG, "OCR falhou: ${e.message}")
            }
            .addOnCompleteListener {
                try {
                    if (!inputBmp.isRecycled) inputBmp.recycle()
                } catch (_: Exception) {}
                analyzing.set(false)
            }
    }

    private fun handleCasinoDetected(result: ScreenCasinoAnalyzer.VisualResult) {
        val domainsToBlock = LinkedHashSet<String>()

        fun addCandidate(raw: String?) {
            val clean = raw?.trim()?.lowercase()?.removePrefix("www.")?.removeSuffix(".") ?: return
            if (!clean.contains(".") || CasinoDetector.isSafeOrInfraDomain(clean)) return
            domainsToBlock.add(clean)
            val root = CasinoDetector.extractRegistrableRoot(clean)
            if (root.contains(".") && !CasinoDetector.isSafeOrInfraDomain(root)) {
                domainsToBlock.add(root)
            }
        }

        addCandidate(result.detectedDomain)

        val recentWindow = if (domainsToBlock.isEmpty()) 25_000L else 10_000L
        val recentDomains = CasinoVpnService.getRecentSuspiciousDomains(recentWindow, 2)
        recentDomains.forEach { addCandidate(it) }

        val domainList = domainsToBlock.toList()
        if (domainList.isNotEmpty()) {
            CasinoDetector.addBlockedDomains(domainList)
            domainList.forEach { ShieldPrefs.addLearnedDomain(applicationContext, it) }
        }

        val primaryDomain = domainList.firstOrNull() ?: "cassino-visual-detectado"
        Log.w(TAG, "CASSINO BLOQUEADO NA TELA ($primaryDomain, lista=$domainList, score=${result.score}): ${result.reasons}")

        val hasNewDomain = domainList.any { reportedDomainsThisSession.add(it) }
        val now = System.currentTimeMillis()
        val prevAlert = lastServerAlertAt.get()
        if (hasNewDomain || now - prevAlert >= SERVER_ALERT_COOLDOWN_MS) {
            lastServerAlertAt.set(now)
            notifyGuardianServerAsync(primaryDomain, domainList, result.score)
        }

        triggerInstantBlockAndSos(primaryDomain, isTamper = false)
    }

    private fun handleTamperAttempt(result: ScreenCasinoAnalyzer.VisualResult) {
        val reason = result.reasons.firstOrNull() ?: "Tentativa de desinstalar ou desligar o Escudo Livre no celular"
        Log.w(TAG, "TENTATIVA DE DESINSTALACAO BLOQUEADA: $reason")
        val now = System.currentTimeMillis()
        if (now - lastTamperAlertAt.get() >= SERVER_ALERT_COOLDOWN_MS) {
            lastTamperAlertAt.set(now)
            notifyTamperServerAsync(reason)
        }
        triggerInstantBlockAndSos("anti-desinstalacao", isTamper = true)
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
                val payload = JSONObject().apply {
                    put("platform", "android")
                    put("source", "android-anti-uninstall")
                    put("reason", reason)
                }.toString()
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload) }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {}
        }.start()
    }

    private fun notifyGuardianServerAsync(domain: String, domains: List<String>, score: Int) {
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
                val payload = JSONObject().apply {
                    put("domain", domain)
                    put("domains", JSONArray(domains))
                    put("source", "android-visual-sentinel")
                    put("autoBlock", true)
                    put("score", score)
                }.toString()
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload) }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {}
        }.start()
    }

    private fun showBlockingOverlay(primaryDomain: String, isTamper: Boolean = false) {
        val wm = getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return
        removeOverlayView()

        val container = FrameLayout(applicationContext).apply {
            setBackgroundColor(Color.parseColor(if (isTamper) "#7F1D1D" else "#0F3D36"))
            isClickable = true
            isFocusable = true
        }

        val label = TextView(applicationContext).apply {
            text = if (isTamper) {
                "🔒 DESINSTALAÇÃO BLOQUEADA\n\nProtegido pelo PIN do Guardião.\nSeu familiar foi avisado no WhatsApp.\n\nSomente o Guardião pode pausar ou remover o Escudo Livre."
            } else {
                "🛡️ Cassino bloqueado pelo Cartada Final\n\nLink salvo no banco de dados:\n$primaryDomain\n\nSaindo do site agora..."
            }
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 19f)
            gravity = Gravity.CENTER
            val pad = (32 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad, pad, pad)
        }
        container.addView(
            label,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
                Gravity.CENTER
            )
        )

        val layoutType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            layoutType,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.OPAQUE
        )

        try {
            wm.addView(container, params)
            activeOverlayView = container
            mainHandler.postDelayed({ removeOverlayView() }, if (isTamper) 4500L else 2800L)
        } catch (e: Exception) {
            Log.w(TAG, "Nao exibiu overlay: ${e.message}")
        }
    }

    private fun removeOverlayView() {
        val view = activeOverlayView ?: return
        activeOverlayView = null
        try {
            val wm = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
            wm?.removeViewImmediate(view)
        } catch (_: Exception) {}
    }

    private fun triggerInstantBlockAndSos(primaryDomain: String, isTamper: Boolean = false) {
        val panicIntent = Intent(this, MainActivity::class.java).apply {
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            )
            putExtra("OPEN_PANIC", true)
            putExtra("FROM_VISUAL_BLOCK", true)
            if (isTamper) {
                putExtra("FROM_TAMPER_BLOCK", true)
            } else {
                putExtra("BLOCKED_DOMAIN", primaryDomain)
            }
        }

        val pendingIntent = PendingIntent.getActivity(
            this,
            if (isTamper) 2003 else 2001,
            panicIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val nm = getSystemService(NotificationManager::class.java)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ALERT_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        val alertNotification = builder
            .setContentTitle(if (isTamper) "Desinstalação bloqueada!" else "Cassino bloqueado e salvo!")
            .setContentText(
                if (isTamper) {
                    "Protegido pelo PIN do Guardião. Alerta enviado ao familiar."
                } else {
                    "Site ($primaryDomain) bloqueado no banco. Saindo agora."
                }
            )
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .setFullScreenIntent(pendingIntent, true)
            .build()

        nm.notify(if (isTamper) 2004 else 2002, alertNotification)

        mainHandler.post {
            if (Settings.canDrawOverlays(this)) {
                showBlockingOverlay(primaryDomain, isTamper)
            }
            try {
                startActivity(panicIntent)
            } catch (_: Exception) {}
        }
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val fgChannel = NotificationChannel(
                CHANNEL_FG_ID,
                "Sentinela Visual Cartada Final",
                NotificationManager.IMPORTANCE_LOW
            )
            val alertChannel = NotificationChannel(
                CHANNEL_ALERT_ID,
                "Alertas SOS de Bloqueio",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                enableVibration(true)
            }
            nm.createNotificationChannel(fgChannel)
            nm.createNotificationChannel(alertChannel)
        }
    }

    private fun buildForegroundNotification(text: String): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_FG_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("Cartada Final — Sentinela Visual")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)
            .build()
    }

    private fun updateForegroundNotification(text: String) {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(1002, buildForegroundNotification(text))
        } catch (_: Exception) {}
    }

    private fun stopSentinelResourcesOnly() {
        isRunning.set(false)
        if (activeInstance === this) {
            activeInstance = null
        }
        workerHandler?.removeCallbacksAndMessages(null)
        mainHandler.post { removeOverlayView() }
        try { imageReader?.setOnImageAvailableListener(null, null) } catch (_: Exception) {}
        try { virtualDisplay?.release() } catch (_: Exception) {}
        virtualDisplay = null
        try { imageReader?.close() } catch (_: Exception) {}
        imageReader = null
        try { mediaProjection?.unregisterCallback(projectionCallback) } catch (_: Exception) {}
        try { mediaProjection?.stop() } catch (_: Exception) {}
        mediaProjection = null
        try { recognizer?.close() } catch (_: Exception) {}
        recognizer = null
        try { workerThread?.quitSafely() } catch (_: Exception) {}
        workerThread = null
        workerHandler = null
        analyzing.set(false)
    }

    private fun stopSentinel() {
        stopSentinelResourcesOnly()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        Log.i(TAG, "App fechado nos recentes — mantendo Sentinela Visual ativo em segundo plano")
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        stopSentinelResourcesOnly()
        super.onDestroy()
    }
}
