$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path $PSScriptRoot -Parent
$OutExe = 'c:\Users\Daniel\Downloads\EscudoLivre-Instalador-PC.exe'
$OutUpdaterExe = 'c:\Users\Daniel\Downloads\EscudoLivre-Atualizador-PC.exe'

$csc = Get-ChildItem "C:\Windows\Microsoft.NET\Framework64\v4.0*\csc.exe" -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
if (-not $csc) {
    throw "Compilador .NET Framework (csc.exe) nao encontrado."
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    throw "Node.js nao encontrado no PATH."
}
$nodeExe = $nodeCmd.Source

Write-Host "[1/4] Sincronizando arquivos e gerando escudo.ico..." -ForegroundColor Cyan
Push-Location $ProjectRoot
try {
    & $nodeExe "scripts\sync-shared.js"
    if ($LASTEXITCODE -ne 0) { throw "Falha em sync-shared.js" }
    & $nodeExe "scripts\make-ico.js"
    if ($LASTEXITCODE -ne 0) { throw "Falha em make-ico.js" }
} finally {
    Pop-Location
}

$stageDir = Join-Path $env:TEMP ("escudo-pc-stage-" + [Guid]::NewGuid().ToString("N"))
$payloadZip = Join-Path $env:TEMP ("escudo-payload-" + [Guid]::NewGuid().ToString("N") + ".zip")

try {
    Write-Host "[2/4] Empacotando arquivos, mega-lista (736k+), node_modules e runtime Node.js..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

    # Pastas principais (app/ excluindo data/ privada; shared/ incluindo blocklist-mega.txt)
    & robocopy (Join-Path $ProjectRoot "app") (Join-Path $stageDir "app") /E /XD "data" /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Falha ao copiar app/" }

    foreach ($dirName in @("shared", "pc-agent", "pc-extension", "scripts", "node_modules")) {
        $srcSub = Join-Path $ProjectRoot $dirName
        if (Test-Path $srcSub) {
            & robocopy $srcSub (Join-Path $stageDir $dirName) /E /NFL /NDL /NJH /NJS /NP | Out-Null
            if ($LASTEXITCODE -ge 8) { throw "Falha ao copiar $dirName/" }
        }
    }

    # Runtime Node.js portatil para funcionar mesmo em PCs sem Node instalado
    $runtimeDir = Join-Path $stageDir "runtime"
    New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
    Copy-Item $nodeExe (Join-Path $runtimeDir "node.exe") -Force

    # Icone e arquivos raiz essenciais
    Copy-Item (Join-Path $ProjectRoot "pc-installer\escudo.ico") (Join-Path $stageDir "escudo.ico") -Force
    foreach ($rootFile in @(
        "package.json",
        "package-lock.json",
        "README.md",
        "Iniciar-Escudo-Livre.bat",
        "Ativar-Blindagem-Completa.bat",
        "Remover-Blindagem.bat",
        "Atualizar-Mega-Lista.bat"
    )) {
        $srcFile = Join-Path $ProjectRoot $rootFile
        if (Test-Path $srcFile) {
            Copy-Item $srcFile (Join-Path $stageDir $rootFile) -Force
        }
    }

    # Compila o Atualizador leve (EscudoLivre-Atualizador-PC.exe) e embute no pacote instalado
    $updaterCs = Join-Path $ProjectRoot "pc-installer\Updater.cs"
    $icoPathPre = Join-Path $ProjectRoot "pc-installer\escudo.ico"
    $manifestPathPre = Join-Path $ProjectRoot "pc-installer\app.manifest"
    if (Test-Path $updaterCs) {
        Write-Host "[2.5/4] Compilando EscudoLivre-Atualizador-PC.exe..." -ForegroundColor Cyan
        if (Test-Path $OutUpdaterExe) { Remove-Item $OutUpdaterExe -Force }
        & $csc `
            /nologo `
            /target:winexe `
            /platform:anycpu `
            /optimize+ `
            /codepage:65001 `
            "/win32icon:$icoPathPre" `
            "/win32manifest:$manifestPathPre" `
            /reference:System.Windows.Forms.dll `
            /reference:System.Drawing.dll `
            "/out:$OutUpdaterExe" `
            $updaterCs
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutUpdaterExe)) {
            throw "Falha ao compilar $OutUpdaterExe (codigo $LASTEXITCODE)."
        }
        Copy-Item $OutUpdaterExe (Join-Path $stageDir "EscudoLivre-Atualizador-PC.exe") -Force
        $upKB = [math]::Round((Get-Item $OutUpdaterExe).Length / 1KB, 1)
        Write-Host "[OK] Atualizador leve gerado: $OutUpdaterExe ($upKB KB)" -ForegroundColor Green
    }

    Write-Host "[3/4] Compactando payload do instalador..." -ForegroundColor Cyan
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory(
        $stageDir,
        $payloadZip,
        [System.IO.Compression.CompressionLevel]::Optimal,
        $false
    )

    $zipMB = [math]::Round((Get-Item $payloadZip).Length / 1MB, 2)
    Write-Host "Payload compactado: $zipMB MB" -ForegroundColor Gray

    Write-Host "[4/4] Compilando EscudoLivre-Instalador-PC.exe..." -ForegroundColor Cyan
    if (Test-Path $OutExe) { Remove-Item $OutExe -Force }

    $installerCs = Join-Path $ProjectRoot "pc-installer\Installer.cs"
    $icoPath = Join-Path $ProjectRoot "pc-installer\escudo.ico"
    $manifestPath = Join-Path $ProjectRoot "pc-installer\app.manifest"

    & $csc `
        /nologo `
        /target:winexe `
        /platform:anycpu `
        /optimize+ `
        /codepage:65001 `
        "/win32icon:$icoPath" `
        "/win32manifest:$manifestPath" `
        "/resource:$payloadZip,escudo-payload.zip" `
        /reference:System.Windows.Forms.dll `
        /reference:System.Drawing.dll `
        /reference:System.IO.Compression.dll `
        /reference:System.IO.Compression.FileSystem.dll `
        /reference:Microsoft.CSharp.dll `
        "/out:$OutExe" `
        $installerCs

    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutExe)) {
        throw "Falha ao compilar $OutExe (codigo $LASTEXITCODE)."
    }

    $exeInfo = Get-Item $OutExe
    $exeMB = [math]::Round($exeInfo.Length / 1MB, 2)
    Write-Host "[OK] Instalador gerado com sucesso: $($exeInfo.FullName) ($exeMB MB)" -ForegroundColor Green
} finally {
    if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force -ErrorAction SilentlyContinue }
    if (Test-Path $payloadZip) { Remove-Item $payloadZip -Force -ErrorAction SilentlyContinue }
}
