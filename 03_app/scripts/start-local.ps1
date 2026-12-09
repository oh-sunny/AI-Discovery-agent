$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
$port = if ($env:PORT) { [int]$env:PORT } else { 4317 }
$healthUrl = "http://127.0.0.1:$port/api/health"
try {
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
    if ($health.ok) { Write-Output "이미 실행 중입니다: http://127.0.0.1:$port"; exit 0 }
} catch { }
$nodePath = (Get-Command node).Source
$supervisorPath = Join-Path $PSScriptRoot 'supervisor.mjs'
Start-Process -FilePath $nodePath -ArgumentList @('"' + $supervisorPath + '"') -WorkingDirectory $appRoot -WindowStyle Hidden | Out-Null
Write-Output "로컬 감독 서버를 시작했습니다. $healthUrl 에서 상태를 확인하세요."
