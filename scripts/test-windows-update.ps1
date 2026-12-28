# Updates released versions the way the app does it, and checks that each stays one app with its data:
# the first one, the last with the former name, and the latest. Then uninstalls them. Removes an
# installed app first, with its data.
param([Parameter(Mandatory)][string]$Installer)
$ErrorActionPreference = "Stop"

$uninstall = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall"
$run = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$repo = "nosmoke/video-library-manager"
$former = "Video Library Manager"
$current = "VoLuMe"
$data = "$env:LOCALAPPDATA\io.github.nosmoke.videolibrarymanager"
$shortcuts = [Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs")

function Check([string]$what, [bool]$passed) {
  if (-not $passed) { throw "Failed: $what" }
  Write-Host "ok: $what"
}
function Wait-Until([string]$what, [scriptblock]$condition) {
  for ($i = 0; $i -lt 60 -and -not (& $condition); $i++) { Start-Sleep 1 }
  Check $what ([bool](& $condition))
}
function Stop-App {
  Get-Process video-library-manager -ErrorAction SilentlyContinue | Stop-Process -Force
  Wait-Until "the app is closed" { -not (Get-Process video-library-manager -ErrorAction SilentlyContinue) }
}
function Uninstall-App([string]$folder) {
  Start-Process "$folder\uninstall.exe" -ArgumentList /S, /DELETEAPPDATA
  Wait-Until "it is uninstalled from $folder" { -not (Test-Path $folder) }
}

function Test-Update([string]$from, [string]$name) {
  Write-Host "Updating $from"
  $folder = "$env:LOCALAPPDATA\$name"
  $otherName = if ($name -eq $former) { $current } else { $former }
  $old = Join-Path ([IO.Path]::GetTempPath()) "vlm-$from"
  gh release download "windows-v$from" --repo $repo --pattern "*-setup.exe" --dir $old --clobber
  if ($LASTEXITCODE) { throw "$from could not be downloaded" }
  Start-Process (Get-ChildItem "$old\*-setup.exe").FullName -ArgumentList /S -Wait
  Check "$from is installed" (Test-Path "$folder\video-library-manager.exe")
  foreach ($place in $shortcuts) { Check "$from has a shortcut in $place" (Test-Path "$place\$name.lnk") }
  New-Item $data -ItemType Directory -Force | Out-Null
  Set-Content "$data\kept.txt" "kept"
  # Starting with Windows still uses the former name.
  Set-ItemProperty $run $former "`"$folder\video-library-manager.exe`""

  # The same arguments as in updates.rs.
  # -Wait would also wait for the app that the installer opens.
  (Start-Process $Installer -ArgumentList /P, /R, /UPDATE -PassThru).WaitForExit()
  Wait-Until "the updated app opens again, from its old folder" {
    (Get-Process video-library-manager -ErrorAction SilentlyContinue).Path -contains "$folder\video-library-manager.exe"
  }
  $version = (Get-Content versions.json | ConvertFrom-Json).windows
  $entry = Get-ItemProperty "$uninstall\$current"
  Check "Windows lists $current $version" ($entry.DisplayName -ceq $current -and $entry.DisplayVersion -eq $version)
  Check "Windows does not list the former name" (-not (Test-Path "$uninstall\$former"))
  Check "there is no second folder" (-not (Test-Path "$env:LOCALAPPDATA\$otherName"))
  foreach ($place in $shortcuts) {
    Check "the shortcut in $place has the new name" (Test-Path "$place\$current.lnk")
    Check "no shortcut in $place has the former name" (-not (Test-Path "$place\$former.lnk"))
  }
  Check "the data is still there" ((Get-Content "$data\kept.txt") -eq "kept")
  Check "it still starts with Windows" ((Get-ItemProperty $run).$former -like "*$folder*")
  $file = (Get-Item "$folder\video-library-manager.exe").VersionInfo
  Check "the program calls itself $current" ($file.FileDescription -ceq $current -and $file.ProductName -ceq $current)

  # The next update finds the installation by its new name.
  Stop-App
  Start-Process $Installer -ArgumentList /P, /UPDATE -Wait
  Check "the next update uses the same folder" (-not (Test-Path "$env:LOCALAPPDATA\$otherName"))
  Check "the next update keeps the shortcut" (Test-Path "$($shortcuts[0])\$current.lnk")

  Uninstall-App $folder
  Wait-Until "it no longer starts with Windows" { -not (Get-ItemProperty $run).$former }
  foreach ($place in $shortcuts) { Check "no shortcut is left in $place" (-not (Test-Path "$place\$current.lnk")) }
}

Stop-App
if (Test-Path "$env:LOCALAPPDATA\$current\uninstall.exe") { Uninstall-App "$env:LOCALAPPDATA\$current" }

Test-Update "0.1.0" $former
Test-Update "0.9.62" $former
$latest = gh release view --repo $repo --json tagName --jq .tagName
if ($LASTEXITCODE) { throw "the latest release was not found" }
Test-Update ($latest -replace "^windows-v") $current
