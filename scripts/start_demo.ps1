<#
Starts OPTIFACT for a demo on a NEW, disposable database. It never opens backend\optifact.db.

  START_DEMO.bat                 set up what is missing, start, open the browser
  START_DEMO.bat -Check          also run the automatic end-to-end check first (about 3 minutes)
  START_DEMO.bat -KeepData       continue with the database of the previous demo
  START_DEMO.bat -NoLlm          do not use the local language model
  START_DEMO.bat -Offline        do not call the two public web services
  Other options: -Port 8010  -NoBrowser
Stop with Ctrl+C.
#>
param([int]$Port = 8010, [switch]$Check, [switch]$KeepData, [switch]$NoLlm, [switch]$Offline, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$py = Join-Path $root 'backend\.venv\Scripts\python.exe'
$demo = Join-Path $root '.demo'
function Write-Step([string]$text) { Write-Host "`n== $text" -ForegroundColor Green }
function Invoke-Native([string]$what, [scriptblock]$command) {
    & $command
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE). See the messages above." }
}
New-Item -ItemType Directory -Force $demo | Out-Null

Write-Step 'Checking this computer'
$free = [math]::Round((New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($root))).AvailableFreeSpace / 1GB, 1)
$sys = [math]::Round((New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($env:TEMP))).AvailableFreeSpace / 1GB, 1)
Write-Host "Free disk: $free GB for OPTIFACT, $sys GB for temporary files"
if ($sys -lt 2) {
    $env:TEMP = $env:TMP = Join-Path $demo 'tmp'
    New-Item -ItemType Directory -Force $env:TEMP | Out-Null
    Write-Host "Temporary files go to $env:TEMP because the system drive is almost full." -ForegroundColor Yellow
}
if ($free -lt 1) { throw 'At least 1 GB of free disk space is needed.' }

if (-not (Test-Path $py)) {
    Write-Step 'Creating the Python environment (first start only, a few minutes)'
    $made = $false
    foreach ($try in @(@('py', '-3.10'), @('python', $null))) {
        if (-not (Get-Command $try[0] -ErrorAction SilentlyContinue)) { continue }
        $pre = @($try[1] | Where-Object { $_ })
        $version = & $try[0] @pre -c 'import sys; print(sys.version_info >= (3, 10))'
        if ($version -eq 'True') { Invoke-Native 'Creating the environment' { & $try[0] @pre -m venv (Join-Path $root 'backend\.venv') }; $made = $true; break }
    }
    if (-not $made) { throw 'Python 3.10 is needed: https://www.python.org/downloads/release/python-31011/ (tick "Add python.exe to PATH").' }
}
& $py -c 'import importlib.util as u, sys; sys.exit(any(u.find_spec(m) is None for m in (''fastapi'', ''ortools'', ''openpyxl'', ''reportlab'', ''multipart'')))'
if ($LASTEXITCODE -ne 0) { Invoke-Native 'Installing the Python packages' { & $py -m pip install --disable-pip-version-check -r (Join-Path $root 'backend\requirements.txt') } }

$dist = Join-Path $root 'frontend\dist\index.html'
$newest = Get-ChildItem (Join-Path $root 'frontend\src') -Recurse -File | Sort-Object LastWriteTime | Select-Object -Last 1
if (-not (Test-Path $dist) -or (Get-Item $dist).LastWriteTime -lt $newest.LastWriteTime) {
    Write-Step 'Building the user interface'
    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'Node.js 22 or newer is needed to build the interface: https://nodejs.org/' }
    Push-Location (Join-Path $root 'frontend')
    try {
        if (-not (Test-Path 'node_modules')) { Invoke-Native 'npm ci' { npm.cmd ci } }
        Invoke-Native 'npm run build' { npm.cmd run build }
    } finally { Pop-Location }
}

if ($Check) {
    Write-Step 'Automatic end-to-end check on its own database'
    $extra = @(); if (-not $Offline) { $extra += '--external' }
    Invoke-Native 'The end-to-end check' { & $py (Join-Path $root 'scripts\verify_e2e.py') --out (Join-Path $demo "check-$(Get-Date -Format yyyyMMdd-HHmmss)") @extra }
}

$last = Get-ChildItem $demo -Filter 'demo-*.db' | Sort-Object Name | Select-Object -Last 1
$db = if ($KeepData -and $last) { $last.FullName } else { Join-Path $demo "demo-$(Get-Date -Format yyyyMMdd-HHmmss).db" }
$env:OPTIFACT_DATABASE_URL = 'sqlite:///' + $db.Replace('\', '/')
$env:OPTIFACT_LLM_MODE = if ($NoLlm) { 'off' } else { 'auto' }
$env:OPTIFACT_EXTERNAL_TOOLS = if ($Offline) { 'off' } else { 'auto' }

$listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, $Port)
try { $listener.Start(); $listener.Stop() } catch { throw "Port $Port is already in use. Close the other program or add: -Port 8020" }

Write-Step "Starting OPTIFACT on http://127.0.0.1:$Port"
Write-Host "Disposable database: $db"
$server = Start-Process $py -ArgumentList '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', $Port, '--log-level', 'warning' -WorkingDirectory (Join-Path $root 'backend') -NoNewWindow -PassThru
try {
    $health = $null
    for ($i = 0; $i -lt 120 -and -not $health; $i++) {
        if ($server.HasExited) { throw 'The server stopped. See the messages above.' }
        try { $health = Invoke-RestMethod "http://127.0.0.1:$Port/api/health" -TimeoutSec 5 } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $health) { throw 'The server did not answer within one minute.' }
    Push-Location (Join-Path $root 'backend')
    try { $ram = & $py -c 'from agents.llm import free_ram_gb; from app.config import settings; f = free_ram_gb(); print(f''{f:.1f} GB free, {settings.ollama_min_free_ram_gb:g} GB needed to load the model'')' } finally { Pop-Location }
    Write-Host "OR-Tools $($health.ortools) | local LLM: $($health.llm.detail) ($($health.llm.model)) | memory: $ram"
    Write-Host 'If the model cannot be used, the plan says so and shows the calculated text instead.'
    Write-Host "`nReady. Press Ctrl+C to stop." -ForegroundColor Green
    if (-not $NoBrowser) { Start-Process "http://127.0.0.1:$Port/data" }
    Wait-Process -Id $server.Id
} finally {
    if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force }
}
