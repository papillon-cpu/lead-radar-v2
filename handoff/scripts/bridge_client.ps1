# Spru Bridge — клиент на чистом PowerShell. Python не нужен.
# Работает через обычный HTTPS (443) к lab-bridge.spru.run. VPN и прокси не нужны.
#
# v2: длинные команды не блокируют канал.
# Команда запускается отдельным процессом с выводом в файл, клиент следит
# за ним и каждые ~40 секунд шлёт heartbeat. Как только процесс закончил —
# результат уходит на сервер.

$ErrorActionPreference = 'Continue'
$Base = 'https://lab-bridge.spru.run'
$Key  = '9f3a7c1d8b5e24607c3b9e15d7a84026'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log  = Join-Path $Here 'bridge_client.log'
$Last = ''
$Beat = Get-Date
$Run  = $null      # текущий запущенный процесс
$RunId = ''
$RunOut = Join-Path $Here 'bridge_run.out'
$RunErr = Join-Path $Here 'bridge_run.err'
$TimeoutSec = 900 # максимум на одну команду

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$enc = [System.Text.Encoding]::UTF8

function Write-Log($m) {
  $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $m"
  Write-Host $line
  try { Add-Content -Path $Log -Value $line -Encoding UTF8 } catch {}
}

function Send-Result($cid, $cmd, $res) {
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
    Write-Log "результат отправлен: $cid"
  } catch {
    Write-Log "отправка не удалась: $_"
  }
}

function Send-Heartbeat {
  $hb = @{
    id     = "hb-$($env:COMPUTERNAME)"
    done   = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    cmd    = 'heartbeat'
    result = "alive: $($env:COMPUTERNAME) | user: $env:USERNAME | bridge ok | running=$($RunId)"
    host   = $env:COMPUTERNAME
  } | ConvertTo-Json -Compress
  try {
    Invoke-RestMethod -Uri "$Base/result?k=$Key" -Method Post -Body $enc.GetBytes($hb) `
      -ContentType 'application/json; charset=utf-8' -TimeoutSec 20 | Out-Null
    $script:Beat = Get-Date
  } catch {
    Write-Log "heartbeat не ушёл: $_"
  }
}

Write-Log 'Spru Lab Bridge запущен (PowerShell-клиент, v2)'
Write-Log "папка: $Here"

while ($true) {
  try {
    # 1) Проверяем, не закончилась ли текущая команда
    if ($Run -ne $null) {
      if ($Run.HasExited) {
        $res = ''
        try { if (Test-Path $RunOut) { $res = (Get-Content $RunOut -Raw -Encoding UTF8) } } catch {}
        try {
          if (Test-Path $RunErr) {
            $e = (Get-Content $RunErr -Raw -Encoding UTF8)
            if ($e -and $e.Trim()) { $res = $res + "`n[stderr] " + $e }
          }
        } catch {}
        Send-Result $RunId $RunCmd $res
        $Run = $null; $RunId = ''
      } elseif (((Get-Date) - $Beat).TotalSeconds -ge 40) {
        Send-Heartbeat
      } elseif (((Get-Date) - $RunStart).TotalSeconds -ge $TimeoutSec) {
        Write-Log "таймаут $TimeoutSec c на $RunId, процесс продолжает работу"
        try { $Run.Kill() } catch {}
        Send-Result $RunId $RunCmd "ТАЙМАУТ: команда выполнялась дольше $TimeoutSec секунд и была остановлена."
        $Run = $null; $RunId = ''
      }
    }

    # 2) Если свободны — берём новую команду
    if ($Run -eq $null) {
      $obj = Invoke-RestMethod -Uri "$Base/next?k=$Key" -TimeoutSec 30 -UseBasicParsing
      $cid = [string]$obj.id
      $cmd = [string]$obj.cmd
      if ($cid -and $cmd -and $cid -ne $Last) {
        $Last = $cid
        Write-Log ">>> [$cid] $cmd"
        $RunId = $cid
        $RunCmd = $cmd
        $RunStart = Get-Date

        # Тело powershell -Command выносим в .ps1, чтобы кавычки и $ не ломались
        $jobFile = Join-Path $Here 'bridge_cmd.cmd'
        $fileCmd = $cmd
        if ($cmd -match '^\s*powershell(?:\.exe)?\s+-NoProfile\s+-Command\s+(.*)$') {
          $script = $Matches[1].Trim()
          if ($script.StartsWith('"') -and $script.EndsWith('"') -and $script.Length -gt 1) {
            $script = $script.Substring(1, $script.Length - 2)
          }
          $ps1 = Join-Path $Here 'bridge_cmd.ps1'
          [System.IO.File]::WriteAllText($ps1, $script, (New-Object System.Text.UTF8Encoding($false)))
          $fileCmd = "powershell -NoProfile -ExecutionPolicy Bypass -File `"$ps1`""
        } else {
          [System.IO.File]::WriteAllText($jobFile, $cmd, (New-Object System.Text.UTF8Encoding($false)))
        }

        Remove-Item $RunOut, $RunErr -ErrorAction SilentlyContinue
        try {
          $Run = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $fileCmd `
                 -RedirectStandardOutput $RunOut -RedirectStandardError $RunErr `
                 -NoNewWindow -PassThru
          Write-Log "запущен pid=$($Run.Id)"
        } catch {
          Send-Result $cid $cmd "ОШИБКА ЗАПУСКА: $_"
          $Run = $null; $RunId = ''
        }
      } elseif (((Get-Date) - $Beat).TotalSeconds -ge 40) {
        Send-Heartbeat
      }
    }
  } catch {
    Write-Log "poll error: $_"
  }
  Start-Sleep -Seconds 5
}
