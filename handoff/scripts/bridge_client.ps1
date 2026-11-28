# Spru Bridge — клиент на чистом PowerShell. Python не нужен.
# Работает через обычный HTTPS (443) к lab-bridge.spru.run. VPN и прокси не нужны.

$ErrorActionPreference = 'Continue'
$Base = 'https://lab-bridge.spru.run'
$Key  = '9f3a7c1d8b5e24607c3b9e15d7a84026'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log  = Join-Path $Here 'bridge_client.log'
$Last = ''
$Beat = Get-Date

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$enc = [System.Text.Encoding]::UTF8

function Write-Log($m) {
  $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $m"
  Write-Host $line
  try { Add-Content -Path $Log -Value $line -Encoding UTF8 } catch {}
}

Write-Log 'Spru Lab Bridge запущен (PowerShell-клиент)'
Write-Log "папка: $Here"

while ($true) {
  try {
    $obj = Invoke-RestMethod -Uri "$Base/next?k=$Key" -TimeoutSec 30 -UseBasicParsing
    $cid = [string]$obj.id
    $cmd = [string]$obj.cmd

    if ($cid -and $cmd -and $cid -ne $Last) {
      $Last = $cid
      Write-Log ">>> [$cid] $cmd"
      $res = ''
      # Команду пишем в файл и запускаем оттуда - так кавычки и $ не ломаются.
      # Если это powershell-скрипт, вынимаем тело и запускаем через -File.
      $jobFile = Join-Path $Here 'bridge_cmd.cmd'
      $runner = "`"$jobFile`""
      if ($cmd -match '^\s*powershell(?:\.exe)?\s+-NoProfile\s+-Command\s+(.*)$') {
        $script = $Matches[1].Trim()
        if ($script.StartsWith('"') -and $script.EndsWith('"') -and $script.Length -gt 1) {
          $script = $script.Substring(1, $script.Length - 2)
        }
        $ps1 = Join-Path $Here 'bridge_cmd.ps1'
        [System.IO.File]::WriteAllText($ps1, $script, (New-Object System.Text.UTF8Encoding($false)))
        $runner = "powershell -NoProfile -ExecutionPolicy Bypass -File `"$ps1`""
      } else {
        [System.IO.File]::WriteAllText($jobFile, $cmd, (New-Object System.Text.UTF8Encoding($false)))
      }
      try {
        $out = cmd /c $runner 2>&1 | Out-String
        $res = $out.Trim()
      } catch {
        $res = "ОШИБКА: $_"
      }
      if ([string]::IsNullOrWhiteSpace($res)) { $res = '(пусто)' }
      if ($res.Length -gt 8000) { $res = $res.Substring(0, 8000) }
      $body = @{
        id     = $cid
        done   = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
        cmd    = $cmd
        result = $res
        host   = $env:COMPUTERNAME
      } | ConvertTo-Json -Compress
      try {
        Invoke-RestMethod -Uri "$Base/result?k=$Key" -Method Post -Body $enc.GetBytes($body) `
          -ContentType 'application/json; charset=utf-8' -TimeoutSec 30 | Out-Null
        Write-Log 'результат отправлен'
      } catch {
        Write-Log "отправка не удалась: $_"
      }
    } elseif (((Get-Date) - $Beat).TotalSeconds -ge 50) {
      # heartbeat раз в ~50 секунд: агент Spru видит, что клиент жив
      try {
        $hb = @{
          id     = "hb-$($env:COMPUTERNAME)"
          done   = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
          cmd    = 'heartbeat'
          result = "alive: $($env:COMPUTERNAME) | user: $env:USERNAME | bridge ok"
          host   = $env:COMPUTERNAME
        } | ConvertTo-Json -Compress
        Invoke-RestMethod -Uri "$Base/result?k=$Key" -Method Post -Body $enc.GetBytes($hb) `
          -ContentType 'application/json; charset=utf-8' -TimeoutSec 20 | Out-Null
        Write-Log 'heartbeat отправлен'
        $Beat = Get-Date
      } catch {
        Write-Log "heartbeat не ушёл: $_"
      }
    }
  } catch {
    Write-Log "poll error: $_"
  }
  Start-Sleep -Seconds 10
}
