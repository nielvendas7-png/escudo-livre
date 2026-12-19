<#
.SYNOPSIS
    Escudo Livre - Blindagem Permanente e Autonoma para Windows
.DESCRIPTION
    Configurado UMA UNICA VEZ (com PIN secreto do Guardiao):
    - Roda em loop continuo em segundo plano e volta automaticamente mesmo se o PC desligar/reiniciar.
    - Filtro DNS Local (736.000+ dominios + motor heuristico) iniciado no boot do Windows (SYSTEM).
    - Servidor Escudo Livre + Sentinela Visual OCR (pt-BR) iniciados automaticamente em segundo plano.
    - Watchdog a cada 5 minutos (SYSTEM) restaura hosts, DNS, politicas do navegador e ressuscita processos fechados.
    - Somente o Guardiao (com o PIN secreto) consegue pausar ou remover a blindagem.
#>

param(
    [Parameter(Mandatory = $false)]
    [ValidateSet("assistente", "instalar", "reparar", "remover", "status")]
    [string]$Acao = "status",

    [Parameter(Mandatory = $false)]
    [string]$ServerUrl = "http://localhost:3845",

    [Parameter(Mandatory = $false)]
    [string]$GuardianPin = "",

    [switch]$BlindagemForte,
    [switch]$BloquearAnonimo,
    [switch]$AutoIniciar
)

$ScriptFullPath = $MyInvocation.MyCommand.Path

# Desativa o modo QuickEdit do console Windows para que clicar na janela NUNCA pause o script esperando tecla
try {
    Add-Type -Name EscudoConsole -Namespace Win32 -MemberDefinition @"
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr GetStdHandle(int nStdHandle);
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool GetConsoleMode(IntPtr hConsoleHandle, out uint lpMode);
        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool SetConsoleMode(IntPtr hConsoleHandle, uint dwMode);
"@ -ErrorAction SilentlyContinue
    $hIn = [Win32.EscudoConsole]::GetStdHandle(-10)
    [uint32]$mode = 0
    if ([Win32.EscudoConsole]::GetConsoleMode($hIn, [ref]$mode)) {
        $newMode = ($mode -band (-bnot 0x0040)) -bor 0x0080
        [void][Win32.EscudoConsole]::SetConsoleMode($hIn, $newMode)
    }
} catch {}
$ProjectRoot = Split-Path $PSScriptRoot -Parent
$HostsDir = "$env:SystemRoot\System32\drivers\etc"
$HostsPath = Join-Path $HostsDir "hosts"
$BackupPath = Join-Path $HostsDir "hosts.escudo-livre.bak"
$LockMetaPath = "$env:ProgramData\EscudoLivre\lock-v3.json"
$WatchdogTaskName = "EscudoLivreWatchdog"
$ServerTaskName = "EscudoLivreServer"
$DnsTaskName = "EscudoLivreDns"
$SentinelTaskName = "EscudoLivreSentinela"
$StartMarker = "# >>> ESCUDO LIVRE START >>>"
$EndMarker = "# <<< ESCUDO LIVRE END <<<"
$LocalBlocklistPath = Join-Path $ProjectRoot "shared\blocklist.json"
$ServerJsPath = Join-Path $ProjectRoot "app\server.js"
$DnsJsPath = Join-Path $ProjectRoot "pc-agent\dns-blocker.js"
$SentinelPs1Path = Join-Path $ProjectRoot "pc-agent\sentinela-visual.ps1"

function Test-IsAdmin {
    $currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($currentIdentity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-NodeExePath {
    $bundled = Join-Path $ProjectRoot "runtime\node.exe"
    if (Test-Path $bundled) { return $bundled }
    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return "C:\Program Files\nodejs\node.exe"
}

function Get-Sha256Hex([string]$Text) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
        $hash = $sha.ComputeHash($bytes)
        return ([BitConverter]::ToString($hash) -replace '-', '').ToLower()
    } finally {
        $sha.Dispose()
    }
}

function New-PinHash([string]$Pin) {
    $salt = [Guid]::NewGuid().ToString("N")
    $digest = Get-Sha256Hex "$salt`:$Pin"
    return "$salt`:$digest"
}

function Test-PinHash([string]$Pin, [string]$Stored) {
    if ([string]::IsNullOrEmpty($Stored) -or -not $Stored.Contains(":")) { return $false }
    $parts = $Stored.Split(":", 2)
    $expected = $parts[1]
    $actual = Get-Sha256Hex "$($parts[0])`:$Pin"
    return ($actual -eq $expected)
}

function Read-PinSecret([string]$PromptText) {
    $sec = Read-Host -Prompt $PromptText -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try {
        return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

function Send-TamperAlertToServer([string]$Reason) {
    try {
        $payload = @{
            platform = "windows"
            source   = "pc-uninstall-guard"
            reason   = $Reason
        } | ConvertTo-Json -Compress
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
        Invoke-RestMethod -Uri "$($ServerUrl.TrimEnd('/'))/api/tamper-alert" `
            -Method Post -Body $bytes -ContentType "application/json; charset=utf-8" -TimeoutSec 3 -ErrorAction SilentlyContinue | Out-Null
    } catch {}
}

function Send-HeartbeatToServer {
    try {
        $payload = @{
            platform             = "windows"
            armed                = [bool](Get-SavedGuardianPinHash)
            vpnRunning           = (Test-LocalDnsListening)
            visualSentinelActive = (Test-VisualSentinelRunning)
            version              = "1.8.4"
        } | ConvertTo-Json -Compress
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
        Invoke-RestMethod -Uri "$($ServerUrl.TrimEnd('/'))/api/heartbeat" `
            -Method Post -Body $bytes -ContentType "application/json; charset=utf-8" -TimeoutSec 3 -ErrorAction SilentlyContinue | Out-Null
    } catch {}
}

function Get-SavedGuardianPinHash {
    $dbJsonPath = Join-Path $ProjectRoot "app\data\db.json"
    if (Test-Path $dbJsonPath) {
        try {
            $dbObj = Get-Content $dbJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($dbObj.profiles) {
                if ($dbObj.profiles.default -and $dbObj.profiles.default.guardianPinWindowsHash) {
                    return [string]$dbObj.profiles.default.guardianPinWindowsHash
                }
                foreach ($prop in $dbObj.profiles.PSObject.Properties) {
                    if ($prop.Value -and $prop.Value.guardianPinWindowsHash) {
                        return [string]$prop.Value.guardianPinWindowsHash
                    }
                }
            }
        } catch {}
    }
    if (Test-Path $LockMetaPath) {
        try {
            $meta = Get-Content $LockMetaPath -Raw | ConvertFrom-Json
            if ($meta.guardianPinHash) { return [string]$meta.guardianPinHash }
        } catch {}
    }
    return ""
}

function Sync-GuardianPinToSystemVault {
    $pinHash = Get-SavedGuardianPinHash
    if ([string]::IsNullOrEmpty($pinHash)) { return }
    try {
        $metaDir = Split-Path $LockMetaPath -Parent
        New-Item -ItemType Directory -Path $metaDir -Force | Out-Null
        $metaObj = $null
        if (Test-Path $LockMetaPath) {
            try { $metaObj = Get-Content $LockMetaPath -Raw | ConvertFrom-Json } catch {}
        }
        if (-not $metaObj) {
            $metaObj = [PSCustomObject]@{
                installedAt     = (Get-Date).ToString("o")
                modoPermanente  = $true
                blindagemForte  = $true
                dnsLocalAtivo   = $true
                bloquearAnonimo = $true
                autoIniciar     = $true
                sentinelaVisual = $true
                guardianPinHash = $pinHash
            }
        } else {
            if ($metaObj.PSObject.Properties["guardianPinHash"]) {
                $metaObj.guardianPinHash = $pinHash
            } else {
                Add-Member -InputObject $metaObj -NotePropertyName "guardianPinHash" -NotePropertyValue $pinHash
            }
        }
        $metaObj | ConvertTo-Json | Set-Content -Path $LockMetaPath -Encoding UTF8
    } catch {}
}

function Lock-InstallFolderAntiUninstall {
    $pinHash = Get-SavedGuardianPinHash
    if ([string]::IsNullOrEmpty($pinHash)) { return }
    try {
        $uninstKey = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\EscudoLivre"
        if (Test-Path $uninstKey) {
            Set-ItemProperty -Path $uninstKey -Name "NoRemove" -Value 1 -Type DWord -ErrorAction SilentlyContinue
        }
    } catch {}
    # Remove eventual bloqueio amplo de versoes antigas para nao travar gravacao de app\data\db.json ou atualizacoes
    if (Test-Path $ProjectRoot) {
        try {
            & icacls $ProjectRoot /remove:d "*S-1-5-32-545" /T /C /Q 2>$null | Out-Null
            & icacls $ProjectRoot /remove:d "*S-1-5-32-544" /T /C /Q 2>$null | Out-Null
            & icacls $ProjectRoot /grant "*S-1-5-18:(OI)(CI)F" /C /Q 2>$null | Out-Null
        } catch {}
    }
    # Protege contra exclusao direta (inclusive por conta Admin local) apenas os arquivos criticos e o cofre do PIN
    # Mantem app\data 100% gravavel e permite desbloqueio limpo via Remover-Blindagem.bat (com PIN) ou Instalador oficial
    $protectedTargets = @(
        (Join-Path $ProjectRoot "Remover-Blindagem.bat"),
        (Join-Path $ProjectRoot "Iniciar-Escudo-Livre.bat"),
        (Join-Path $ProjectRoot "pc-agent\escudo-windows.ps1"),
        (Join-Path $ProjectRoot "pc-agent\dns-blocker.js"),
        (Join-Path $ProjectRoot "pc-agent\sentinela-visual.ps1"),
        (Join-Path $ProjectRoot "app\server.js"),
        "$env:ProgramData\EscudoLivre"
    )
    foreach ($t in $protectedTargets) {
        if (Test-Path $t) {
            try {
                & icacls $t /grant "*S-1-5-18:F" /C /Q 2>$null | Out-Null
                & icacls $t /deny "*S-1-5-32-545:(D,DC)" /C /Q 2>$null | Out-Null
                & icacls $t /deny "*S-1-5-32-544:(D,DC)" /C /Q 2>$null | Out-Null
            } catch {}
        }
    }
}

function Unlock-InstallFolderForRemoval {
    try {
        $uninstKey = "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\EscudoLivre"
        if (Test-Path $uninstKey) {
            Remove-ItemProperty -Path $uninstKey -Name "NoRemove" -ErrorAction SilentlyContinue
        }
    } catch {}
    foreach ($dir in @($ProjectRoot, "$env:ProgramData\EscudoLivre")) {
        if (Test-Path $dir) {
            try {
                & icacls $dir /remove:d "*S-1-5-32-545" /T /C /Q 2>$null | Out-Null
                & icacls $dir /remove:d "*S-1-5-32-544" /T /C /Q 2>$null | Out-Null
                & attrib -R "$dir\*" /S /D 2>$null | Out-Null
            } catch {}
        }
    }
}

function Get-BlocklistDomains {
    try {
        $response = Invoke-RestMethod -Uri "$($ServerUrl.TrimEnd('/'))/api/blocklist" -TimeoutSec 2 -ErrorAction Stop
        if ($response.domains -and $response.domains.Count -gt 0) {
            return $response.domains
        }
    } catch {}

    if (Test-Path $LocalBlocklistPath) {
        $json = Get-Content $LocalBlocklistPath -Raw -Encoding UTF8 | ConvertFrom-Json
        return $json.domains
    }
    throw "Nao foi possivel localizar a lista de bloqueio."
}

function Remove-EscudoSection([string]$Content) {
    if ([string]::IsNullOrEmpty($Content)) { return "" }
    $pattern = "(?s)\r?\n?$([regex]::Escape($StartMarker)).*?$([regex]::Escape($EndMarker))\r?\n?"
    return [regex]::Replace($Content, $pattern, "`r`n").TrimEnd()
}

function Apply-HostsBlocklist {
    if (-not (Test-Path $HostsDir)) {
        New-Item -ItemType Directory -Path $HostsDir -Force | Out-Null
    }

    $raw = ""
    if (Test-Path $HostsPath) {
        if (-not (Test-Path $BackupPath)) {
            Copy-Item $HostsPath $BackupPath -Force -ErrorAction SilentlyContinue
        }
        Set-ItemProperty -Path $HostsPath -Name IsReadOnly -Value $false -ErrorAction SilentlyContinue
        $raw = Get-Content $HostsPath -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
        if ($null -eq $raw) { $raw = "" }
    } else {
        $raw = "# Arquivo hosts inicializado pelo Escudo Livre"
    }

    $domains = Get-BlocklistDomains | Sort-Object -Unique
    $clean = Remove-EscudoSection $raw

    $commonSubdomains = @("www", "br", "m", "pt", "app", "play")
    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add($StartMarker)
    $lines.Add("# Atualizado em: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')")
    foreach ($d in $domains) {
        $dom = "$d".Trim().ToLower()
        if ($dom -and $dom -notmatch '\s') {
            $lines.Add("0.0.0.0 $dom")
            foreach ($sub in $commonSubdomains) {
                if (-not $dom.StartsWith("$sub.")) {
                    $lines.Add("0.0.0.0 $sub.$dom")
                }
            }
        }
    }
    $lines.Add($EndMarker)

    $prefix = if ([string]::IsNullOrWhiteSpace($clean)) { "" } else { $clean + "`r`n`r`n" }
    $finalContent = $prefix + ($lines -join "`r`n") + "`r`n"
    Set-Content -Path $HostsPath -Value $finalContent -Encoding ASCII
    ipconfig /flushdns | Out-Null
    return $domains.Count
}

function Set-BrowserPolicies([bool]$DisableDoH, [bool]$DisableIncognito) {
    $browserKeys = @(
        @{ Path = "HKLM:\SOFTWARE\Policies\Google\Chrome"; IncognitoName = "IncognitoModeAvailability" },
        @{ Path = "HKLM:\SOFTWARE\Policies\Microsoft\Edge"; IncognitoName = "InPrivateModeAvailability" },
        @{ Path = "HKLM:\SOFTWARE\Policies\BraveSoftware\Brave"; IncognitoName = "IncognitoModeAvailability" }
    )

    foreach ($bk in $browserKeys) {
        if (-not (Test-Path $bk.Path)) {
            New-Item -Path $bk.Path -Force | Out-Null
        }
        if ($DisableDoH) {
            New-ItemProperty -Path $bk.Path -Name "DnsOverHttpsMode" -Value "off" -PropertyType String -Force | Out-Null
            New-ItemProperty -Path $bk.Path -Name "BuiltInDnsClientEnabled" -Value 0 -PropertyType DWord -Force | Out-Null
        }
        if ($DisableIncognito) {
            New-ItemProperty -Path $bk.Path -Name $bk.IncognitoName -Value 1 -PropertyType DWord -Force | Out-Null
        }
    }
}

function Clear-BrowserPolicies {
    $browserKeys = @(
        @{ Path = "HKLM:\SOFTWARE\Policies\Google\Chrome"; IncognitoName = "IncognitoModeAvailability" },
        @{ Path = "HKLM:\SOFTWARE\Policies\Microsoft\Edge"; IncognitoName = "InPrivateModeAvailability" },
        @{ Path = "HKLM:\SOFTWARE\Policies\BraveSoftware\Brave"; IncognitoName = "IncognitoModeAvailability" }
    )
    foreach ($bk in $browserKeys) {
        if (Test-Path $bk.Path) {
            Remove-ItemProperty -Path $bk.Path -Name "DnsOverHttpsMode" -ErrorAction SilentlyContinue
            Remove-ItemProperty -Path $bk.Path -Name "BuiltInDnsClientEnabled" -ErrorAction SilentlyContinue
            Remove-ItemProperty -Path $bk.Path -Name $bk.IncognitoName -ErrorAction SilentlyContinue
        }
    }
}

function Test-LocalDnsListening {
    $udp = Get-NetUDPEndpoint -LocalAddress "127.0.0.1" -LocalPort 53 -ErrorAction SilentlyContinue
    return [bool]$udp
}

function Ensure-DnsBlockerRunning([bool]$ForceRestart = $false) {
    if ($ForceRestart) {
        Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like "*dns-blocker.js*" } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 350
    }
    if (Test-LocalDnsListening) { return $true }
    $nodeExe = Get-NodeExePath
    if ((Test-Path $nodeExe) -and (Test-Path $DnsJsPath)) {
        Start-Process -FilePath $nodeExe -ArgumentList "`"$DnsJsPath`"" -WorkingDirectory $ProjectRoot -WindowStyle Hidden
        # Aguarda ate 8 segundos (testando a cada 500ms) para carregar a mega-lista de 736k dominios e abrir a porta 53
        for ($i = 0; $i -lt 16; $i++) {
            Start-Sleep -Milliseconds 500
            if (Test-LocalDnsListening) { return $true }
        }
    }
    return $false
}

function Apply-SystemDnsToLocalhost {
    $adapters = Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq "Up" }
    foreach ($ad in $adapters) {
        try {
            Set-DnsClientServerAddress -InterfaceIndex $ad.ifIndex -ServerAddresses @("127.0.0.1") -ErrorAction SilentlyContinue
        } catch {}
    }
    ipconfig /flushdns | Out-Null
}

function Reset-SystemDnsToAutomatic {
    $adapters = Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq "Up" }
    foreach ($ad in $adapters) {
        try {
            Set-DnsClientServerAddress -InterfaceIndex $ad.ifIndex -ResetServerAddresses -ErrorAction SilentlyContinue
        } catch {}
    }
    ipconfig /flushdns | Out-Null
}

function Test-ServerPortReady([int]$Port = 3845, [int]$TimeoutMs = 300) {
    $tcp = $null
    try {
        $tcp = New-Object System.Net.Sockets.TcpClient
        $iar = $tcp.BeginConnect("127.0.0.1", $Port, $null, $null)
        if ($iar.AsyncWaitHandle.WaitOne($TimeoutMs, $false) -and $tcp.Connected) {
            $tcp.EndConnect($iar)
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        if ($tcp) { try { $tcp.Close() } catch {} }
    }
}

function Ensure-BackgroundServerRunning {
    if (Test-ServerPortReady -Port 3845 -TimeoutMs 300) { return $true }

    $nodeExe = Get-NodeExePath
    if ((Test-Path $nodeExe) -and (Test-Path $ServerJsPath)) {
        Start-Process -FilePath $nodeExe -ArgumentList "`"$ServerJsPath`"" -WorkingDirectory $ProjectRoot -WindowStyle Hidden
        return $true
    }
    return $false
}

function Test-VisualSentinelRunning {
    $p = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*sentinela-visual.ps1*" }
    return [bool]$p
}

function Ensure-VisualSentinelRunning {
    if (Test-VisualSentinelRunning) { return $true }
    if (Test-Path $SentinelPs1Path) {
        Start-Process -FilePath "powershell.exe" `
            -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$SentinelPs1Path`"" `
            -WorkingDirectory $ProjectRoot -WindowStyle Hidden
        return $true
    }
    return $false
}

function Register-PerpetualTask([string]$TaskName, [string]$Execute, [string]$Arguments, [string]$TriggerType, [bool]$AsSystem) {
    $action = New-ScheduledTaskAction -Execute $Execute -Argument $Arguments -WorkingDirectory $ProjectRoot
    if ($TriggerType -eq "Startup") {
        $trigger = New-ScheduledTaskTrigger -AtStartup
    } else {
        $trigger = New-ScheduledTaskTrigger -AtLogOn
    }
    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -StartWhenAvailable `
        -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -RestartCount 999 `
        -RestartInterval (New-TimeSpan -Minutes 1)

    if ($AsSystem) {
        $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
        Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
    } else {
        Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -RunLevel Highest -Force | Out-Null
    }
}

function Install-FullProtection([bool]$Strong, [bool]$BlockIncog, [bool]$AutoStart, [bool]$EnableVisualSentinel, [string]$PinHash) {
    Write-Host ""
    Write-Host "[1/6] Aplicando bloqueio de cassinos e subdominios no Windows..." -ForegroundColor Cyan
    $count = Apply-HostsBlocklist

    $metaDir = Split-Path $LockMetaPath -Parent
    New-Item -ItemType Directory -Path $metaDir -Force | Out-Null

    $dnsOk = $false
    if ($Strong) {
        Write-Host "[2/6] Iniciando Filtro DNS Permanente (736.000+ dominios + motor inteligente)..." -ForegroundColor Cyan
        $dnsOk = Ensure-DnsBlockerRunning -ForceRestart $true
        if ($dnsOk) {
            Write-Host "[3/6] Direcionando DNS do Windows para o Escudo Livre..." -ForegroundColor Cyan
            Apply-SystemDnsToLocalhost
            $nodeExe = Get-NodeExePath
            Register-PerpetualTask -TaskName $DnsTaskName -Execute $nodeExe -Arguments "`"$DnsJsPath`"" -TriggerType "Startup" -AsSystem $true
        } else {
            Write-Host "[2/6] Porta 53 ocupada - mantendo protecao via hosts + Sentinela Visual." -ForegroundColor Yellow
        }
    }

    # Preserva PIN anterior caso esteja apenas atualizando sem informar novo PIN
    $finalPinHash = $PinHash
    if ([string]::IsNullOrEmpty($finalPinHash) -and (Test-Path $LockMetaPath)) {
        try {
            $oldMeta = Get-Content $LockMetaPath -Raw | ConvertFrom-Json
            if ($oldMeta.guardianPinHash) { $finalPinHash = $oldMeta.guardianPinHash }
        } catch {}
    }

    $metaObj = @{
        installedAt = (Get-Date).ToString("o")
        modoPermanente = $true
        blindagemForte = $Strong
        dnsLocalAtivo = $dnsOk
        bloquearAnonimo = $BlockIncog
        autoIniciar = $AutoStart
        sentinelaVisual = $EnableVisualSentinel
        guardianPinHash = $finalPinHash
    }
    $metaObj | ConvertTo-Json | Set-Content -Path $LockMetaPath -Encoding UTF8

    if ($Strong -or $BlockIncog) {
        Write-Host "[4/6] Travando politicas do Chrome, Edge e Brave (sem DoH e sem Aba Anonima)..." -ForegroundColor Cyan
        Set-BrowserPolicies -DisableDoH $true -DisableIncognito $BlockIncog
        if (Test-Path $HostsPath) {
            Set-ItemProperty -Path $HostsPath -Name IsReadOnly -Value $true -ErrorAction SilentlyContinue
        }

        Write-Host "[5/6] Registrando Watchdog perpetuo (2 min - SYSTEM)..." -ForegroundColor Cyan
        $wdAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$ScriptFullPath`" -Acao reparar -ServerUrl `"$ServerUrl`"" -WorkingDirectory $ProjectRoot
        $wdTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 2) -RepetitionDuration (New-TimeSpan -Days 3650)
        $wdSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
        $wdPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
        Register-ScheduledTask -TaskName $WatchdogTaskName -Action $wdAction -Trigger $wdTrigger -Settings $wdSettings -Principal $wdPrincipal -Force | Out-Null
    }

    Write-Host "[6/6] Registrando inicio automatico apos reiniciar o PC (Painel + Sentinela Visual)..." -ForegroundColor Cyan
    if ($AutoStart) {
        # Reinicia o servidor web para garantir que a versao mais recente (dual-stack IPv4+IPv6) esteja rodando
        Get-NetTCPConnection -LocalPort 3845 -ErrorAction SilentlyContinue |
            Select-Object -ExpandProperty OwningProcess -Unique |
            Where-Object { $_ -gt 4 } |
            ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 400
        $nodeExe = Get-NodeExePath
        Register-PerpetualTask -TaskName $ServerTaskName -Execute $nodeExe -Arguments "`"$ServerJsPath`"" -TriggerType "Logon" -AsSystem $false
        Ensure-BackgroundServerRunning | Out-Null
    }
    if ($EnableVisualSentinel) {
        Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -like "*sentinela-visual.ps1*" } |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Milliseconds 300
        Register-PerpetualTask -TaskName $SentinelTaskName -Execute "powershell.exe" `
            -Arguments "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$SentinelPs1Path`"" `
            -TriggerType "Logon" -AsSystem $false
        Ensure-VisualSentinelRunning | Out-Null
    }

    Sync-GuardianPinToSystemVault
    Lock-InstallFolderAntiUninstall
    Send-HeartbeatToServer

    Write-Host ""
    Write-Host "==============================================================" -ForegroundColor Green
    Write-Host "  ESCUDO LIVRE ATIVO EM MODO PERMANENTE!" -ForegroundColor Green
    Write-Host "==============================================================" -ForegroundColor Green
    Write-Host "  - Protecao continua     : ATIVA (volta sozinha mesmo se o PC desligar)"
    Write-Host "  - Filtro DNS (736k+)    : $(if ($dnsOk) { 'ATIVO (porta 53)' } else { 'via hosts' })" -ForegroundColor Green
    Write-Host "  - Sentinela Visual OCR  : $(if ($EnableVisualSentinel) { 'ATIVO em segundo plano' } else { 'Desligado' })" -ForegroundColor Green
    Write-Host "  - Janela Anonima        : $(if ($BlockIncog) { 'BLOQUEADA (Chrome/Edge/Brave)' } else { 'Permitida' })"
    Write-Host "  - Watchdog (2 min)      : ATIVO (ressuscita servicos se fecharem)"
    Write-Host "  - Trava de remocao      : $(if ($finalPinHash) { 'PIN SECRETO DO GUARDIAO' } else { 'Confirmacao manual' })" -ForegroundColor Cyan
    Write-Host ""
}

if ($Acao -eq "status") {
    $raw = if (Test-Path $HostsPath) { Get-Content $HostsPath -Raw -ErrorAction SilentlyContinue } else { "" }
    if ($raw -and $raw.Contains($StartMarker)) {
        $count = ([regex]::Matches($raw, "0\.0\.0\.0\s+")).Count
        Write-Host "[Escudo Livre] ATIVO EM MODO PERMANENTE ($count entradas no hosts)." -ForegroundColor Green
    } else {
        Write-Host "[Escudo Livre] INATIVO no nivel do sistema Windows." -ForegroundColor Yellow
    }

    Write-Host "  - Filtro DNS Local (127.0.0.1:53): $(if (Test-LocalDnsListening) { 'ATIVO' } else { 'INATIVO' })" -ForegroundColor Cyan
    Write-Host "  - Sentinela Visual OCR           : $(if (Test-VisualSentinelRunning) { 'ATIVO' } else { 'INATIVO' })" -ForegroundColor Cyan

    if (Test-Path $LockMetaPath) {
        $meta = Get-Content $LockMetaPath -Raw | ConvertFrom-Json
        Write-Host "  - Modo Permanente                : $($meta.modoPermanente)" -ForegroundColor Cyan
        Write-Host "  - Anonimo bloqueado              : $($meta.bloquearAnonimo)" -ForegroundColor Cyan
        Write-Host "  - PIN do Guardiao configurado    : $([bool]$meta.guardianPinHash)" -ForegroundColor Cyan
    }
    exit 0
}

if (-not (Test-IsAdmin)) {
    Write-Host "[ERRO] Execute como ADMINISTRADOR (de duplo clique em Ativar-Blindagem-Completa.bat)." -ForegroundColor Red
    exit 1
}

if ($Acao -eq "reparar") {
    $raw = if (Test-Path $HostsPath) { Get-Content $HostsPath -Raw -ErrorAction SilentlyContinue } else { "" }
    if (-not ($raw -and $raw.Contains($StartMarker))) {
        Apply-HostsBlocklist | Out-Null
    }
    if (Test-Path $LockMetaPath) {
        $meta = Get-Content $LockMetaPath -Raw | ConvertFrom-Json
        if ($meta.blindagemForte) {
            if (Test-Path $HostsPath) {
                Set-ItemProperty -Path $HostsPath -Name IsReadOnly -Value $true -ErrorAction SilentlyContinue
            }
            Set-BrowserPolicies -DisableDoH $true -DisableIncognito ([bool]$meta.bloquearAnonimo)
            $nodeExe = Get-NodeExePath
            if ($meta.dnsLocalAtivo) {
                $dnsTask = Get-ScheduledTask -TaskName $DnsTaskName -ErrorAction SilentlyContinue
                if (-not $dnsTask -or $dnsTask.State -eq "Disabled") {
                    if ((Test-Path $nodeExe) -and (Test-Path $DnsJsPath)) {
                        Register-PerpetualTask -TaskName $DnsTaskName -Execute $nodeExe -Arguments "`"$DnsJsPath`"" -TriggerType "Startup" -AsSystem $true
                    }
                }
                if (Ensure-DnsBlockerRunning) {
                    Apply-SystemDnsToLocalhost
                }
            }
        }
        if ($meta.autoIniciar) {
            $nodeExe = Get-NodeExePath
            $srvTask = Get-ScheduledTask -TaskName $ServerTaskName -ErrorAction SilentlyContinue
            if (-not $srvTask -or $srvTask.State -eq "Disabled") {
                if ((Test-Path $nodeExe) -and (Test-Path $ServerJsPath)) {
                    Register-PerpetualTask -TaskName $ServerTaskName -Execute $nodeExe -Arguments "`"$ServerJsPath`"" -TriggerType "Logon" -AsSystem $false
                }
            }
            Ensure-BackgroundServerRunning | Out-Null
        }
        if ($meta.sentinelaVisual) {
            $senTask = Get-ScheduledTask -TaskName $SentinelTaskName -ErrorAction SilentlyContinue
            if (-not $senTask -or $senTask.State -eq "Disabled") {
                if (Test-Path $SentinelPs1Path) {
                    Register-PerpetualTask -TaskName $SentinelTaskName -Execute "powershell.exe" `
                        -Arguments "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$SentinelPs1Path`"" `
                        -TriggerType "Logon" -AsSystem $false
                }
            }
            if (-not (Test-VisualSentinelRunning)) {
                try { Start-ScheduledTask -TaskName $SentinelTaskName -ErrorAction SilentlyContinue } catch {}
            }
        }
    }
    Sync-GuardianPinToSystemVault
    Lock-InstallFolderAntiUninstall
    Send-HeartbeatToServer
    exit 0
}

if ($Acao -eq "assistente") {
    Clear-Host
    Write-Host "==============================================================" -ForegroundColor Cyan
    Write-Host "  ESCUDO LIVRE - ATIVANDO BLINDAGEM PERMANENTE NO WINDOWS" -ForegroundColor Cyan
    Write-Host "==============================================================" -ForegroundColor Cyan
    Write-Host "Nenhuma pergunta aqui! A configuracao do PIN e do WhatsApp"
    Write-Host "e feita diretamente na janela inicial do Escudo Livre."
    Write-Host ""

    Install-FullProtection -Strong $true -BlockIncog $true -AutoStart $true -EnableVisualSentinel $true -PinHash ""

    Write-Host "Aguardando servidor ficar 100% pronto na porta 3845..." -ForegroundColor Cyan
    for ($i = 0; $i -lt 25; $i++) {
        if (Test-ServerPortReady -Port 3845 -TimeoutMs 300) { break }
        Start-Sleep -Milliseconds 300
    }

    Write-Host "Reiniciando Chrome/Edge/Brave e abrindo o Escudo Livre..." -ForegroundColor Yellow
    foreach ($procName in @("chrome", "msedge", "brave")) {
        Get-Process -Name $procName -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 2
    $appBrowserExe = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($appBrowserExe) {
        Start-Process -FilePath $appBrowserExe -ArgumentList "--app=http://127.0.0.1:3845"
    } else {
        Start-Process "http://127.0.0.1:3845"
    }
    Write-Host "Pronto! Conclua a configuracao unica na janela que acabou de abrir." -ForegroundColor Green
    exit 0
}

if ($Acao -eq "instalar") {
    $pinHash = if ($GuardianPin.Length -ge 4) { New-PinHash $GuardianPin } else { "" }
    Install-FullProtection -Strong ([bool]$BlindagemForte) -BlockIncog ([bool]$BloquearAnonimo) -AutoStart ([bool]$AutoIniciar) -EnableVisualSentinel ([bool]$BlindagemForte) -PinHash $pinHash
    exit 0
}

if ($Acao -eq "remover") {
    Sync-GuardianPinToSystemVault
    $expectedPinHash = Get-SavedGuardianPinHash

    if ($expectedPinHash) {
        Send-TamperAlertToServer "Janela de desinstalacao aberta no PC"
        Write-Host ""
        Write-Host "==============================================================" -ForegroundColor Yellow
        Write-Host "  ACESSO RESTRITO AO GUARDIAO - ESCUDO LIVRE" -ForegroundColor Yellow
        Write-Host "==============================================================" -ForegroundColor Yellow
        Write-Host "Se voce esta em recaida agora, feche esta janela, respire fundo"
        Write-Host "e ligue para o CVV (188) ou para seu familiar de confianca."
        Write-Host ""
        $typedPin = Read-PinSecret "Digite o PIN secreto do Guardiao para autorizar a remocao"
        if (-not (Test-PinHash $typedPin $expectedPinHash)) {
            Send-TamperAlertToServer "PIN incorreto digitado ao tentar desinstalar o Escudo Livre no PC"
            Write-Host "[BLOQUEADO] PIN incorreto! A blindagem continua ativa e seu Guardiao foi avisado." -ForegroundColor Red
            exit 1
        }
    }

    $confirm = Read-Host "Confirmacao final do Guardiao: digite REMOVER para desativar"
    if ($confirm -ne "REMOVER") {
        Write-Host "[Escudo Livre] Remocao cancelada! A protecao continua ativa." -ForegroundColor Green
        exit 0
    }

    Unlock-InstallFolderForRemoval

    foreach ($tn in @($WatchdogTaskName, $ServerTaskName, $DnsTaskName, $SentinelTaskName)) {
        schtasks /Delete /F /TN $tn 2>$null | Out-Null
    }

    Reset-SystemDnsToAutomatic
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*dns-blocker.js*" -or $_.CommandLine -like "*app\server.js*" -or $_.CommandLine -like "*app/server.js*" -or $_.CommandLine -like "*escudo-livre*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    # Tambem encerra qualquer processo ainda segurando a porta 3845
    Get-NetTCPConnection -LocalPort 3845 -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique |
        Where-Object { $_ -gt 4 } |
        ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*sentinela-visual.ps1*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

    Clear-BrowserPolicies
    if (Test-Path $HostsPath) {
        Set-ItemProperty -Path $HostsPath -Name IsReadOnly -Value $false -ErrorAction SilentlyContinue
        $raw = Get-Content $HostsPath -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
        $clean = Remove-EscudoSection $raw
        Set-Content -Path $HostsPath -Value ($clean + "`r`n") -Encoding ASCII
    }
    Remove-Item $LockMetaPath -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $ProjectRoot "app\data\db.json") -Force -ErrorAction SilentlyContinue
    Remove-Item (Join-Path $ProjectRoot "app\data\state.json") -Force -ErrorAction SilentlyContinue
    Remove-Item -Path "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\EscudoLivre" -Force -ErrorAction SilentlyContinue
    ipconfig /flushdns | Out-Null

    Write-Host "[Escudo Livre] Blindagem, PIN (Windows + Web), DNS, Sentinela Visual e Watchdog removidos." -ForegroundColor Yellow
}
