# Updates the last version with the former name, 0.9.62, the way the app does it, and checks that it
# stays one app with its data. Then uninstalls it. Removes an installed app first, with its data.
param([Parameter(Mandatory)][string]$Installer)
$ErrorActionPreference = "Stop"

$uninstall = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall"
$run = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$former = "Video Library Manager"
$formerFolder = "$env:LOCALAPPDATA\$former"
$newFolder = "$env:LOCALAPPDATA\VoLuMe"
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
  Wait-Until "it is uninstalled from $folder" { -not (Test-Path "$folder\uninstall.exe") }
}

Stop-App
if (Test-Path "$newFolder\uninstall.exe") { Uninstall-App $newFolder }

$old = Join-Path ([IO.Path]::GetTempPath()) "vlm-0.9.62"
gh release download windows-v0.9.62 --repo nosmoke/video-library-manager --pattern "*-setup.exe" --dir $old --clobber
if ($LASTEXITCODE) { throw "0.9.62 could not be downloaded" }
Start-Process (Get-ChildItem "$old\*-setup.exe").FullName -ArgumentList /S -Wait
Check "0.9.62 is installed" (Test-Path "$formerFolder\video-library-manager.exe")
foreach ($folder in $shortcuts) { Check "0.9.62 has a shortcut in $folder" (Test-Path "$folder\$former.lnk") }
New-Item $data -ItemType Directory -Force | Out-Null
Set-Content "$data\kept.txt" "kept"
Set-ItemProperty $run $former "`"$formerFolder\video-library-manager.exe`""

# The same arguments as in updates.rs.
# -Wait would also wait for the app that the installer opens.
(Start-Process $Installer -ArgumentList /P, /R, /UPDATE -PassThru).WaitForExit()
Wait-Until "the updated app opens again, from its old folder" {
  (Get-Process video-library-manager -ErrorAction SilentlyContinue).Path -contains "$formerFolder\video-library-manager.exe"
}
$version = (Get-Content versions.json | ConvertFrom-Json).windows
$entry = Get-ItemProperty "$uninstall\VoLuMe"
Check "Windows lists VoLuMe $version" ($entry.DisplayName -ceq "VoLuMe" -and $entry.DisplayVersion -eq $version)
Check "Windows no longer lists the former name" (-not (Test-Path "$uninstall\$former"))
Check "there is no second folder" (-not (Test-Path $newFolder))
foreach ($folder in $shortcuts) {
  Check "the shortcut in $folder has the new name" (Test-Path "$folder\VoLuMe.lnk")
  Check "the former shortcut in $folder is gone" (-not (Test-Path "$folder\$former.lnk"))
}
Check "the data is still there" ((Get-Content "$data\kept.txt") -eq "kept")
Check "it still starts with Windows" ((Get-ItemProperty $run).$former -like "*$formerFolder*")
$file = (Get-Item "$formerFolder\video-library-manager.exe").VersionInfo
Check "the program calls itself VoLuMe" ($file.FileDescription -ceq "VoLuMe" -and $file.ProductName -ceq "VoLuMe")

# The next update finds the installation by its new name.
Stop-App
Start-Process $Installer -ArgumentList /P, /UPDATE -Wait
Check "the next update uses the same folder" (-not (Test-Path $newFolder))
Check "the next update keeps the shortcut" (Test-Path "$($shortcuts[0])\VoLuMe.lnk")

Uninstall-App $formerFolder
Wait-Until "it no longer starts with Windows" { -not (Get-ItemProperty $run).$former }
foreach ($folder in $shortcuts) { Check "no shortcut is left in $folder" (-not (Test-Path "$folder\VoLuMe.lnk")) }
