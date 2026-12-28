# Replaces the installed Swarm Browser, and a portable one, as they are closed, with the
# very code the app uses (src/appUpdate.cjs). Swarm Browser must be installed already.
param([Parameter(Mandatory)][string]$Installer, [Parameter(Mandatory)][string]$Portable)
$ErrorActionPreference = 'Stop'

$exe = Join-Path $env:LOCALAPPDATA 'Programs\Swarm Browser\Swarm Browser.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Swarm Browser.lnk'
$code = (Resolve-Path 'src/appUpdate.cjs').Path
$setup = (Resolve-Path $Installer).Path

function Running { @(Get-Process 'Swarm Browser' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }) }
# No limit of its own: the workflow step ends a test that never gets there, and this line says where.
function Wait-Until($what, [scriptblock]$check) {
  Write-Host "Waiting until $what"
  while (-not (& $check)) { Start-Sleep 1 }
}

function Update-Installed([bool]$open) {
  # Sets the file apart from the one the installer writes.
  (Get-Item $exe).CreationTime = [datetime]'2001-01-01'
  node -e "require(process.argv[1]).runInstaller(process.argv[2], { open: process.argv[3] === 'True' }).unref()" $code $setup $open
  if ($LASTEXITCODE -ne 0) { throw 'The installer did not start' }
  Wait-Until 'the installer is done' {
    -not (Get-Process ([IO.Path]::GetFileNameWithoutExtension($setup)) -ErrorAction SilentlyContinue) -and (Test-Path $exe) -and (Get-Item $exe).CreationTime.Year -ne 2001
  }
  if (-not (Test-Path $shortcut)) { throw 'The shortcut is gone' }
}

Start-Process $exe
Wait-Until 'the app opens' { (Running).Count -gt 0 }
$before = (Running)[0].Id
Update-Installed $true
Wait-Until 'the new version opens' { (Running).Count -gt 0 -and (Running)[0].Id -ne $before }
Write-Host 'The open app was replaced, and opened again.'

Get-Process 'Swarm Browser' | Stop-Process -Force
Update-Installed $false
Start-Sleep 5
if ((Running).Count -gt 0) { throw 'The app opened although it had been closed' }
Write-Host 'The closed app was replaced, and stayed closed.'

$folder = Join-Path $env:RUNNER_TEMP "bob's portable"
New-Item -ItemType Directory -Force $folder | Out-Null
$own = Join-Path $folder 'Mine.exe'
Copy-Item $Portable $own
(Get-Item $own).LastWriteTime = [datetime]'2001-01-01'
$launcher = Start-Process $own -PassThru
Wait-Until 'the portable app opens' { (Running).Count -gt 0 }
$before = (Running)[0].Id
node -e "require(process.argv[1]).replaceLater(process.argv[2], { open: true, target: process.argv[3] }).unref()" $code (Resolve-Path $Portable).Path $own
if ($LASTEXITCODE -ne 0) { throw 'The replacement did not start' }
Start-Sleep 5
if ($launcher.HasExited) { throw 'The portable app was ended' }
Get-Process 'Swarm Browser' | Stop-Process -Force
Wait-Until 'the portable app is replaced' { (Test-Path $own) -and (Get-Item $own).LastWriteTime.Year -ne 2001 }
Wait-Until 'the new portable app opens' { (Running).Count -gt 0 -and (Running)[0].Id -ne $before }
if (Test-Path "$own.new") { throw 'A file was left behind' }
Get-Process 'Swarm Browser' | Stop-Process -Force
Write-Host 'The portable app was replaced once it had closed, and opened again.'
