# Отчёт по диску и памяти ноутбука + доочистка. Запускается на ноутбуке через Spru Bridge.
# Ничего не удаляет без проверки: сначала показывает, что найдено.

$ErrorActionPreference = "Continue"
$Log = "D:\wt_move.log"

function Get-Bytes($p) {
  if (Test-Path $p) { return (Get-Item $p).Length }
  return 0
}
function Get-FolderGB($p) {
  if (-not (Test-Path $p)) { return 0 }
  $s = (Get-ChildItem $p -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
  if ($null -eq $s) { return 0 }
  return [math]::Round($s / 1GB, 2)
}

Write-Output "=== СВОБОДНОЕ МЕСТО ==="
Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null } | ForEach-Object {
  Write-Output ("{0}: свободно {1} ГБ из {2} ГБ" -f $_.Name, [math]::Round($_.Free/1GB,2), [math]::Round(($_.Used+$_.Free)/1GB,2))
}

Write-Output ""
Write-Output "=== ПАМЯТЬ ==="
$os = Get-CimInstance Win32_OperatingSystem
$total = [math]::Round($os.TotalVisibleMemorySize/1MB,2)
$free  = [math]::Round($os.FreePhysicalMemory/1MB,2)
Write-Output ("RAM: {0} ГБ всего, {1} ГБ свободно" -f $total, $free)
Write-Output ("Виртуальная память (подкачка): {0} ГБ" -f [math]::Round($os.TotalVirtualMemorySize/1MB,2))
Write-Output ("Файл подкачки: {0}" -f (Get-CimInstance Win32_PageFileUsage | ForEach-Object { "$($_.Name) = $([math]::Round($_.AllocatedBaseSize/1024,2)) ГБ (пик $($_.PeakUsage) МБ)" }))

Write-Output ""
Write-Output "=== WAR THUNDER: ПЕРЕНОС ==="
$src = "C:\Users\User\AppData\Local\WarThunder"
$dst = "D:\WTcache"
Write-Output ("Исходник {0}: {1} ГБ, существует = {2}" -f $src, (Get-FolderGB $src), (Test-Path $src))
Write-Output ("Приёмник {0}: {1} ГБ, существует = {2}" -f $dst, (Get-FolderGB $dst), (Test-Path $dst))
$j = Get-Item $src -ErrorAction SilentlyContinue
if ($j -and $j.LinkType -eq "Junction") {
  Write-Output ("Junction есть -> {0}" -f $j.Target)
} else {
  Write-Output "Junction НЕ создан (папка осталась обычной)"
}
if (Test-Path $Log) {
  Write-Output "--- хвост D:\wt_move.log ---"
  Get-Content $Log -Tail 15
} else {
  Write-Output "Лога D:\wt_move.log нет — перенос не запускался или лог удалён"
}

Write-Output ""
Write-Output "=== ТОП-КРУПНЫХ ПАПОК C:\Users\User\AppData\Local ==="
Get-ChildItem "C:\Users\User\AppData\Local" -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object {
  [PSCustomObject]@{ GB = (Get-FolderGB $_.FullName); Name = $_.Name }
} | Sort-Object GB -Descending | Select-Object -First 12 | ForEach-Object { Write-Output ("{0,8} ГБ  {1}" -f $_.GB, $_.Name) }

Write-Output ""
Write-Output "=== КАНДИДАТЫ НА УДАЛЕНИЕ (ничего не удаляем на этом шаге) ==="
$anthropic = Get-ChildItem "C:\Users\User\AppData\Local\AnthropicClaude" -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^\d' } | Sort-Object Name
foreach ($d in $anthropic) { Write-Output ("AnthropicClaude {0}: {1} ГБ" -f $d.Name, (Get-FolderGB $d.FullName)) }
Write-Output ("WinGet кэш: {0} ГБ" -f (Get-FolderGB "$env:LOCALAPPDATA\Microsoft\WinGet"))
Write-Output ("Packages: {0} ГБ" -f (Get-FolderGB "$env:LOCALAPPDATA\Packages"))
Write-Output ("Temp: {0} ГБ" -f (Get-FolderGB "$env:TEMP"))
Write-Output ("D:\CodexScratch\spry-bot\pe2_build\node_modules: {0} ГБ" -f (Get-FolderGB "D:\CodexScratch\spry-bot\pe2_build\node_modules"))

Write-Output ""
Write-Output "=== ПРОЦЕССЫ-ТЯЖЕЛОВЕСЫ (топ по памяти) ==="
Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 10 | ForEach-Object {
  Write-Output ("{0,-28} {1,7} МБ" -f $_.ProcessName, [math]::Round($_.WorkingSet64/1MB,0))
}
Write-Output "ГОТОВО"
