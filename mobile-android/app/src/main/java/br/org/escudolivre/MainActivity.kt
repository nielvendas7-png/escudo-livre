package br.org.escudolivre

import android.Manifest
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.CountDownTimer
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

/**
 * Tela principal do Escudo Livre (Android).
 * Fluxo nativo: o usuario instala o app, conecta ao servidor do Escudo Livre,
 * libera as permissoes (Administrador, Acessibilidade e VPN) e define o PIN secreto do Guardiao.
 * Depois de ativado, o escudo roda em modo permanente (volta sozinho ao reiniciar)
 * e envia alertas automaticos ao WhatsApp do familiar via servidor.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView
    private lateinit var serverBox: LinearLayout
    private lateinit var serverUrlInput: EditText
    private lateinit var profileIdInput: EditText
    private lateinit var btnAdmin: Button
    private lateinit var btnAccessibility: Button
    private lateinit var btnActivatePermanent: Button
    private lateinit var btnGuardianUnlock: Button

    private val realityMessages = listOf(
        "PARE AGORA. Esse dinheiro que você ia jogar fora é o suor do seu trabalho e o futuro da sua família.",
        "Pense nos seus filhos e em quem te ama. Eles precisam de você presente, não destruído por dívidas de cassino.",
        "A banca NUNCA perde. O algoritmo foi programado para tirar sua casa, seu carro e sua paz — feche isso agora.",
        "Lembre da vergonha e do aperto no peito depois da última perda. Você NÃO precisa passar por isso de novo hoje.",
        "Cada depósito em cassino tira comida da mesa, atrasa contas e destrói anos de conquista em minutos.",
        "Seu suor vale muito mais do que alimentar dono de cassino clandestino. Proteja seus bens e sua família!",
        "Você não vai recuperar o que perdeu jogando mais — só vai cavar um buraco maior. Pare enquanto há tempo.",
        "Olhe ao redor: sua casa, sua família, sua dignidade. Nenhuma aposta vale perder tudo o que você construiu.",
        "A fissura passa em poucos minutos, mas o estrago financeiro de uma recaída dura meses ou anos. Respire fundo!",
        "Se você precisa esconder de quem ama que está apostando, você já sabe que isso está te destruindo. Feche agora."
    )

    private val vpnPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            startShieldVpn()
        } else {
            Toast.makeText(this, "Permissão VPN necessária para bloquear os cassinos.", Toast.LENGTH_LONG).show()
        }
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ ->
        requestVpnAndStart()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Se ja esta armado, garante que a VPN esteja ligada automaticamente sem perguntar nada
        if (ShieldPrefs.isArmed(this) && !CasinoVpnService.isRunning.get() && VpnService.prepare(this) == null) {
            startShieldVpn()
        }

        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#EEF2EF"))
            isFillViewport = true
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(48, 72, 48, 64)
        }

        val title = TextView(this).apply {
            text = "Escudo Livre"
            textSize = 28f
            setTextColor(Color.parseColor("#132420"))
        }

        val subtitle = TextView(this).apply {
            text = "Proteção permanente contra cassinos online e recaídas"
            textSize = 15f
            setTextColor(Color.parseColor("#4E635D"))
            gravity = Gravity.CENTER
            setPadding(0, 8, 0, 20)
        }

        statusText = TextView(this).apply {
            textSize = 15f
            setTextColor(Color.parseColor("#146C5E"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 22)
        }

        // Caixa de conexao com o servidor (para alertas automaticos no WhatsApp + sincronizacao)
        serverBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            setPadding(32, 28, 32, 28)
        }

        val serverTitle = TextView(this).apply {
            text = "Conexão com seu servidor (para alerta no WhatsApp)"
            textSize = 14f
            setTextColor(Color.parseColor("#132420"))
            setPadding(0, 0, 0, 12)
        }

        serverUrlInput = EditText(this).apply {
            hint = "https://escudo-livre-xxxx.onrender.com"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setText(ShieldPrefs.getServerUrl(this@MainActivity))
            setTextColor(Color.parseColor("#132420"))
        }

        profileIdInput = EditText(this).apply {
            hint = "Código do perfil (opcional — ex: escudo-...)"
            inputType = InputType.TYPE_CLASS_TEXT
            val savedProf = ShieldPrefs.getProfileId(this@MainActivity)
            if (savedProf != "default") setText(savedProf)
            setTextColor(Color.parseColor("#132420"))
        }

        val btnSaveServer = Button(this).apply {
            text = "Salvar conexão do servidor"
            setBackgroundColor(Color.parseColor("#24453E"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                val url = serverUrlInput.text.toString().trim()
                val prof = profileIdInput.text.toString().trim().ifEmpty { "default" }
                ShieldPrefs.setSyncConfig(this@MainActivity, url, prof)
                Toast.makeText(this@MainActivity, "Servidor salvo!", Toast.LENGTH_SHORT).show()
            }
        }

        serverBox.addView(serverTitle)
        serverBox.addView(serverUrlInput)
        serverBox.addView(profileIdInput)
        serverBox.addView(btnSaveServer)

        btnAdmin = Button(this).apply {
            text = "1. Liberar Trava Anti-Desinstalação"
            setBackgroundColor(Color.parseColor("#24453E"))
            setTextColor(Color.WHITE)
            setOnClickListener { requestDeviceAdmin() }
        }

        btnAccessibility = Button(this).apply {
            text = "2. Liberar Anti-Sabotagem & Aba Anônima"
            setBackgroundColor(Color.parseColor("#2D564D"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                Toast.makeText(
                    this@MainActivity,
                    "Procure 'Escudo Livre' em Serviços Instalados e ative.",
                    Toast.LENGTH_LONG
                ).show()
                startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
        }

        btnActivatePermanent = Button(this).apply {
            text = "3. Definir PIN do Guardião e Ativar Escudo"
            setBackgroundColor(Color.parseColor("#146C5E"))
            setTextColor(Color.WHITE)
            setOnClickListener { promptGuardianPinAndArm() }
        }

        val btnPanic = Button(this).apply {
            text = "SOS — Estou com vontade de jogar"
            setBackgroundColor(Color.parseColor("#C93B4B"))
            setTextColor(Color.WHITE)
            setOnClickListener { showPanicDialog() }
        }

        val btnCvv = Button(this).apply {
            text = "Ligar CVV (188 — Gratuito 24h)"
            setBackgroundColor(Color.parseColor("#354F49"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:188")))
            }
        }

        btnGuardianUnlock = Button(this).apply {
            text = "Acesso do Guardião (PIN)"
            setBackgroundColor(Color.parseColor("#DCE4E0"))
            setTextColor(Color.parseColor("#132420"))
            setOnClickListener { promptGuardianDisarm() }
        }

        val spacer = {
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = 20 }
        }

        root.addView(title)
        root.addView(subtitle)
        root.addView(statusText)
        root.addView(serverBox, spacer())
        root.addView(btnAdmin, spacer())
        root.addView(btnAccessibility, spacer())
        root.addView(btnActivatePermanent, spacer())
        root.addView(btnPanic, spacer())
        root.addView(btnCvv, spacer())
        root.addView(btnGuardianUnlock, spacer())

        scroll.addView(root)
        setContentView(scroll)
        refreshUi()

        if (intent?.getBooleanExtra("OPEN_PANIC", false) == true) {
            showPanicDialog()
        }
    }

    override fun onResume() {
        super.onResume()
        refreshUi()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.getBooleanExtra("OPEN_PANIC", false)) {
            showPanicDialog()
        }
    }

    private fun isDeviceAdminEnabled(): Boolean {
        val dpm = getSystemService(DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val compName = ComponentName(this, AntiUninstallAdminReceiver::class.java)
        return dpm.isAdminActive(compName)
    }

    private fun isAccessibilityEnabled(): Boolean {
        val expected = "${packageName}/${AntiBypassAccessibilityService::class.java.name}"
        val enabled = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        return enabled.contains(expected) || enabled.contains(AntiBypassAccessibilityService::class.java.simpleName)
    }

    private fun refreshUi() {
        val armed = ShieldPrefs.isArmed(this)
        val adminOk = isDeviceAdminEnabled()
        val accOk = isAccessibilityEnabled()

        btnAdmin.text = if (adminOk) "1. Trava Anti-Desinstalação (ATIVA)" else "1. Liberar Trava Anti-Desinstalação"
        btnAccessibility.text = if (accOk) "2. Anti-Sabotagem & Aba Anônima (ATIVA)" else "2. Liberar Anti-Sabotagem & Aba Anônima"

        if (armed) {
            val vpnState = if (CasinoVpnService.isRunning.get()) "VPN ATIVA" else "RELIGANDO VPN..."
            statusText.text = "ESCUDO PERMANENTE ATIVO ($vpnState)\nVolta sozinho ao reiniciar o celular"
            serverBox.visibility = View.GONE
            btnActivatePermanent.visibility = View.GONE
            btnGuardianUnlock.visibility = View.VISIBLE
        } else {
            statusText.text = "Passo a passo: conecte seu servidor, libere as permissões abaixo e ative com o PIN do Guardião"
            serverBox.visibility = View.VISIBLE
            btnActivatePermanent.visibility = View.VISIBLE
            btnGuardianUnlock.visibility = View.GONE
        }
    }

    private fun promptGuardianPinAndArm() {
        // Salva link do servidor antes de travar
        val url = serverUrlInput.text.toString().trim()
        val prof = profileIdInput.text.toString().trim().ifEmpty { "default" }
        if (url.isNotEmpty()) {
            ShieldPrefs.setSyncConfig(this, url, prof)
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 24, 48, 8)
        }
        val input1 = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            hint = "PIN secreto do Guardião (4+ dígitos)"
        }
        val input2 = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            hint = "Confirme o PIN do Guardião"
        }
        container.addView(input1)
        container.addView(input2)

        AlertDialog.Builder(this)
            .setTitle("Configuração Única")
            .setMessage("Peça ao seu Guardião (familiar ou pessoa de confiança) para digitar um PIN secreto. Depois de ativar, o Escudo bloqueia cassinos em segundo plano e volta sozinho ao reiniciar.")
            .setView(container)
            .setPositiveButton("Ativar Escudo") { _, _ ->
                val pin = input1.text.toString().trim()
                val pinConfirm = input2.text.toString().trim()
                if (pin.length < 4) {
                    Toast.makeText(this, "Digite um PIN com pelo menos 4 dígitos.", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                if (pin != pinConfirm) {
                    Toast.makeText(this, "Os dois PINs não conferem.", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                ShieldPrefs.armWithGuardianPin(this, pin)
                requestNotificationThenVpn()
                refreshUi()
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun requestNotificationThenVpn() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            requestVpnAndStart()
        }
    }

    private fun promptGuardianDisarm() {
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            hint = "Digite o PIN do Guardião"
        }
        AlertDialog.Builder(this)
            .setTitle("Acesso do Guardião")
            .setMessage("Somente o Guardião deve pausar a proteção.")
            .setView(input)
            .setPositiveButton("Autorizar pausa") { _, _ ->
                if (ShieldPrefs.verifyGuardianPin(this, input.text.toString().trim())) {
                    ShieldPrefs.disarm(this)
                    val stopIntent = Intent(this, CasinoVpnService::class.java).apply {
                        action = CasinoVpnService.ACTION_STOP
                    }
                    startService(stopIntent)
                    Toast.makeText(this, "Proteção pausada pelo Guardião.", Toast.LENGTH_SHORT).show()
                    refreshUi()
                } else {
                    Toast.makeText(this, "PIN incorreto! Proteção mantida ativa.", Toast.LENGTH_LONG).show()
                }
            }
            .setNegativeButton("Manter protegido", null)
            .show()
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
        refreshUi()
    }

    private fun requestDeviceAdmin() {
        val compName = ComponentName(this, AntiUninstallAdminReceiver::class.java)
        val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
            putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, compName)
            putExtra(
                DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                "Ative para impedir a desinstalação do Escudo Livre durante uma recaída."
            )
        }
        startActivity(intent)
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

    private fun showPanicDialog() {
        sendPanicAlertToServerAsync()
        val msg = realityMessages.random()
        val dialog = AlertDialog.Builder(this)
            .setTitle("PARE E PENSE NA SUA FAMÍLIA")
            .setMessage(
                "$msg\n\n" +
                "Respire fundo por 30 segundos:\n" +
                "• Inspire devagar contando até 4\n" +
                "• Segure por 4 segundos\n" +
                "• Solte o ar contando até 4\n\n" +
                "Seu familiar já foi notificado pelo Escudo Livre. Peça ajuda agora."
            )
            .setCancelable(false)
            .setPositiveButton("Aguarde 30s...", null)
            .setNeutralButton("Ligar CVV 188") { _, _ ->
                startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:188")))
            }
            .create()

        dialog.setOnShowListener {
            val positiveBtn = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            positiveBtn.isEnabled = false
            object : CountDownTimer(30000L, 1000L) {
                override fun onTick(millisUntilFinished: Long) {
                    val secs = (millisUntilFinished / 1000L) + 1L
                    positiveBtn.text = "Aguarde ${secs}s..."
                }

                override fun onFinish() {
                    positiveBtn.isEnabled = true
                    positiveBtn.text = "Vou resistir e proteger minha família"
                    positiveBtn.setOnClickListener { dialog.dismiss() }
                }
            }.start()
        }
        dialog.show()
    }
}
