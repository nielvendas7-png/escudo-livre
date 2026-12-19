<#
.SYNOPSIS
    Escudo Livre - Sentinela Visual Local (Print em Memoria + OCR pt-BR Nativo + UI Automation)
.DESCRIPTION
    Monitora a janela ativa a cada poucos segundos 100% localmente no PC (nenhum print e salvo em disco):
    1) Le o titulo e a barra de endereco do navegador (Chrome, Edge, Brave, Firefox, Opera) sem precisar de extensao.
    2) Faz leitura visual OCR nativa do Windows (pt-BR) em memoria RAM para identificar interfaces de
       cassino, slots (Tigrinho/Fortune), roleta e cupons de apostas esportivas mesmo em dominios novos.
    3) Ao detectar cassino/aposta: fecha a aba (Ctrl+W) ou minimiza o app, auto-bloqueia o dominio
       e abre a Tela de Reflexao e Respiracao (SOS) do Escudo Livre imediatamente.
.EXAMPLE
    .\sentinela-visual.ps1
    .\sentinela-visual.ps1 -TestarImagem "C:\caminho\print.jpg"
#>

param(
    [Parameter(Mandatory = $false)]
    [string]$ServerUrl = "http://127.0.0.1:3845",

    [Parameter(Mandatory = $false)]
    [int]$IntervaloSegundos = 4,

    [Parameter(Mandatory = $false)]
    [string]$TestarImagem = ""
)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

# Win32 APIs para ler janela ativa, dimensoes e minimizar em caso de bloqueio
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class EscudoWin32 {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }
}
"@

# Ativa DPI Awareness para capturar 100% da janela sem cortes em telas 125%/150%
[void][EscudoWin32]::SetProcessDPIAware()

# Carrega tipos WinRT para OCR nativo do Windows (100% offline, em memoria)
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType = WindowsRuntime]

$AsTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($WinRtTask, [Type]$ResultType) {
    $netTask = $AsTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
    $completed = $netTask.Wait(4000)
    if (-not $completed) { return $null }
    return $netTask.Result
}

$OcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $OcrEngine) {
    $lang = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Select-Object -First 1
    if ($lang) {
        $OcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    }
}

function Invoke-OcrOnBitmap([System.Drawing.Bitmap]$Bitmap) {
    if (-not $OcrEngine -or -not $Bitmap) { return "" }
    $memStream = $null
    $winrtStream = $null
    $writer = $null
    $softBmp = $null
    try {
        $memStream = New-Object System.IO.MemoryStream
        $Bitmap.Save($memStream, [System.Drawing.Imaging.ImageFormat]::Png)
        $bytes = $memStream.ToArray()

        $winrtStream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
        $writer = New-Object Windows.Storage.Streams.DataWriter($winrtStream.GetOutputStreamAt(0))
        $writer.WriteBytes($bytes)
        $storeTask = $writer.StoreAsync()
        while ($storeTask.Status -eq 'Started') { Start-Sleep -Milliseconds 10 }
        $writer.DetachStream() | Out-Null

        $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($winrtStream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        if (-not $decoder) { return "" }
        $softBmp = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        if (-not $softBmp) { return "" }
        $ocrResult = Await-WinRT ($OcrEngine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])
        if ($ocrResult -and $ocrResult.Text) {
            return $ocrResult.Text
        }
        return ""
    } catch {
        return ""
    } finally {
        if ($softBmp) { try { $softBmp.Dispose() } catch {} }
        if ($writer) { try { $writer.Dispose() } catch {} }
        if ($winrtStream) { try { $winrtStream.Dispose() } catch {} }
        if ($memStream) { try { $memStream.Dispose() } catch {} }
    }
}

function Capture-WindowBitmap([IntPtr]$Hwnd) {
    $rect = New-Object EscudoWin32+RECT
    if (-not [EscudoWin32]::GetWindowRect($Hwnd, [ref]$rect)) { return $null }
    $w = $rect.Right - $rect.Left
    $h = $rect.Bottom - $rect.Top
    if ($w -lt 200 -or $h -lt 150) { return $null }

    # Limita a dimensao maxima da tela primaria para evitar erro fora dos limites
    $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $x = [Math]::Max($bounds.Left, $rect.Left)
    $y = [Math]::Max($bounds.Top, $rect.Top)
    $cw = [Math]::Min($w, $bounds.Right - $x)
    $ch = [Math]::Min($h, $bounds.Bottom - $y)
    if ($cw -lt 200 -or $ch -lt 150) { return $null }

    $bmp = New-Object System.Drawing.Bitmap($cw, $ch)
    $gfx = [System.Drawing.Graphics]::FromImage($bmp)
    try {
        $gfx.CopyFromScreen($x, $y, 0, 0, $bmp.Size, [System.Drawing.CopyPixelOperation]::SourceCopy)
        return $bmp
    } catch {
        $bmp.Dispose()
        return $null
    } finally {
        $gfx.Dispose()
    }
}

function Get-BrowserAddressBarUrl([IntPtr]$Hwnd) {
    try {
        $root = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
        if (-not $root) { return "" }
        $cond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Edit
        )
        $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
        foreach ($el in $edits) {
            $name = $el.Current.Name
            if ($name -match "endereço|address|pesquisa|search|url") {
                $vp = $null
                if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
                    $val = $vp.Current.Value
                    if ($val -and $val -match '\.') {
                        return $val
                    }
                }
            }
        }
    } catch {}
    return ""
}

function Send-ScreenForAnalysis([string]$Title, [string]$Url, [string]$OcrText, [string]$ProcName) {
    $payload = @{
        windowTitle = $Title
        browserUrl  = $Url
        ocrText     = $OcrText
        processName = $ProcName
    } | ConvertTo-Json -Compress

    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
        return Invoke-RestMethod -Uri "$($ServerUrl.TrimEnd('/'))/api/analyze-screen" `
            -Method Post -Body $bytes -ContentType "application/json; charset=utf-8" -TimeoutSec 4 -ErrorAction Stop
    } catch {
        # Fallback local simples se o servidor web estiver desligado
        $combined = "$Title $Url $OcrText"
        if ($combined -match "(cupom de apostas|cassino ao vivo|fortune tiger|jogo do tigrinho|bônus de primeiro depósito|melbet|rab0na|20bet|betano|bet365)") {
            return @{ blocked = $true; score = 90; reasons = @("Detecção visual offline de cassino/apostas") }
        }
        return @{ blocked = $false; score = 0; reasons = @() }
    }
}

# --- MODO TESTE EM UMA IMAGEM ---
if ($TestarImagem) {
    if (-not (Test-Path $TestarImagem)) {
        Write-Error "Arquivo nao encontrado: $TestarImagem"
        exit 1
    }
    $bmp = [System.Drawing.Bitmap]::FromFile((Resolve-Path $TestarImagem).Path)
    try {
        $ocr = Invoke-OcrOnBitmap $bmp
        Write-Host "=== TEXTO LIDO PELO OCR NATIVO (pt-BR) ===" -ForegroundColor Cyan
        Write-Host $ocr
        Write-Host ""
        $result = Send-ScreenForAnalysis -Title "Teste Visual" -Url "https://site-aleatorio-nao-listado.example" -OcrText $ocr -ProcName "chrome"
        Write-Host "=== RESULTADO DO SENTINELA VISUAL ===" -ForegroundColor Yellow
        Write-Host ("Bloqueado : " + $result.blocked)
        Write-Host ("Pontuacao : " + $result.score + "/100")
        Write-Host ("Motivos   : " + (($result.reasons) -join " | "))
    } finally {
        $bmp.Dispose()
    }
    exit 0
}

# --- MODO MONITORAMENTO CONTINUO (EXCLUSIVO PARA NAVEGADORES — NUNCA ATRAPALHA OUTRAS TAREFAS) ---
$BrowserProcs = @("chrome", "msedge", "brave", "firefox", "opera", "vivaldi")
$SafeUrlSkipPattern = "(localhost|127\.0\.0\.1|onrender\.com|kiwify\.|gov\.br|cvv\.org\.br|jogadoresanonimos|nubank|itau|bradesco|santander|caixa\.gov|bb\.com\.br|inter\.co|mercadolivre|mercadopago|amazon\.|shopee\.|ifood\.|netflix\.|spotify\.|youtube\.|whatsapp\.|mail\.google|docs\.google|drive\.google|meet\.google|teams\.microsoft|zoom\.us|office\.com|outlook\.|linkedin\.|canva\.|notion\.|github\.|chatgpt\.|gemini\.google)"
$LastIntervention = [DateTime]::MinValue

Write-Host "==============================================================" -ForegroundColor Cyan
Write-Host "  CARTADA FINAL - SENTINELA VISUAL ATIVO (OCR pt-BR Local)" -ForegroundColor Cyan
Write-Host "==============================================================" -ForegroundColor Cyan
Write-Host "  - Foco total : monitora APENAS navegadores (nao atrapalha Word, Excel, trabalho, jogos ou outros apps)."
Write-Host "  - Privacidade: prints processados apenas na RAM (nunca salvos em disco)."
Write-Host "  - Acao       : fecha APENAS a aba da aposta e abre a tela SOS de respiracao."
Write-Host ""

while ($true) {
    try {
        Start-Sleep -Seconds $IntervaloSegundos

        if (((Get-Date) - $LastIntervention).TotalSeconds -lt 20) {
            continue
        }

        $hwnd = [EscudoWin32]::GetForegroundWindow()
        if ($hwnd -eq [IntPtr]::Zero) { continue }

        [uint32]$procId = 0
        [void][EscudoWin32]::GetWindowThreadProcessId($hwnd, [ref]$procId)
        $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
        $procName = if ($proc) { $proc.ProcessName.ToLower() } else { "" }

        # Nunca interrompe nem monitora programas de trabalho/estudo/lazer fora do navegador
        $isBrowser = $BrowserProcs -contains $procName
        if (-not $isBrowser) { continue }

        $sb = New-Object System.Text.StringBuilder 512
        [void][EscudoWin32]::GetWindowText($hwnd, $sb, 512)
        $title = $sb.ToString().Trim()
        if (-not $title -or $title -match "Cartada Final|Escudo Livre|localhost:3845|127\.0\.0\.1:3845|sos=1|chrome-extension") { continue }

        $browserUrl = Get-BrowserAddressBarUrl $hwnd
        if ($browserUrl -and $browserUrl -match "localhost:3845|127\.0\.0\.1:3845|sos=1|chrome-extension") { continue }
        if ($browserUrl -and $browserUrl -match $SafeUrlSkipPattern) {
            # Permite busca no Google passar pelo filtro de buscas de bets, mas pula todo o resto seguro
            if ($browserUrl -notmatch "google\.[^/]+/search|bing\.com/search|duckduckgo\.com/\?q=") {
                continue
            }
        }

        # Captura em memoria RAM e executa OCR nativo local
        $ocrText = ""
        $bmp = Capture-WindowBitmap $hwnd
        if ($bmp) {
            try {
                $ocrText = Invoke-OcrOnBitmap $bmp
            } finally {
                $bmp.Dispose()
            }
        }

        if (-not $browserUrl -and -not $ocrText) { continue }

        $res = Send-ScreenForAnalysis -Title $title -Url $browserUrl -OcrText $ocrText -ProcName $procName
        if ($res -and $res.blocked) {
            $LastIntervention = Get-Date
            $motivo = if ($res.reasons -and $res.reasons.Count -gt 0) { $res.reasons[0] } else { "Cassino ou aposta detectada na tela" }
            Write-Host "[$(Get-Date -Format 'HH:mm:ss')] BLOQUEADO ($($res.score)/100): $title -> $motivo" -ForegroundColor Red

            if ($isBrowser) {
                # Fecha a aba ativa do cassino imediatamente
                [System.Windows.Forms.SendKeys]::SendWait("^w")
            } else {
                # Minimiza app/emulador
                [void][EscudoWin32]::ShowWindow($hwnd, 6)
            }

            Start-Sleep -Milliseconds 350
            # URL limpa em modo janela de app para nunca disparar o proprio Sentinela em loop
            $sosUrl = "$($ServerUrl.TrimEnd('/'))/?sos=1"
            $appBrowserExe = @(
                "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
                "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
                "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
                "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
                "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
            ) | Where-Object { Test-Path $_ } | Select-Object -First 1
            if ($appBrowserExe) {
                Start-Process -FilePath $appBrowserExe -ArgumentList "--app=$sosUrl"
            } else {
                Start-Process $sosUrl
            }
        }
    } catch {
        # Continua resiliente sem derrubar o sentinela
    }
}
