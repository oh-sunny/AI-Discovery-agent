$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
$runtimeDir = Join-Path $appRoot '.data'
$runtimeFile = Join-Path $runtimeDir 'runtime.json'
$port = if (Test-Path -LiteralPath $runtimeFile) { [int](Get-Content -Raw -LiteralPath $runtimeFile | ConvertFrom-Json).port } elseif ($env:PORT) { [int]$env:PORT } else { 4317 }
$healthUrl = "http://127.0.0.1:$port/api/health"
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
New-Item -ItemType File -Force -Path (Join-Path $runtimeDir 'stop-supervisor') | Out-Null
for ($attempt = 0; $attempt -lt 15; $attempt++) {
    Start-Sleep -Milliseconds 400
    try { $null = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1 }
    catch { Write-Output '로컬 앱이 종료되었습니다. SQLite 데이터는 보존했습니다.'; exit 0 }
}
Write-Output '이 앱의 감독 서버에 종료 신호를 남겼습니다. 기존 4173/4187 서버는 조작하지 않습니다.'
