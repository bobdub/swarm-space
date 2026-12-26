# Replaces the installed Swarm Browser, and a portable one, while they are open, with the
# very code the app uses (src/appUpdate.cjs). Swarm Browser must be installed already.
param([Parameter(Mandatory)][string]$Installer, [Parameter(Mandatory)][string]$Portable)
$ErrorActionPreference = 'Stop'

$exe = Join-Path $env:LOCALAPPDATA 'Programs\Swarm Browser\Swarm Browser.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Swarm Browser.lnk'
$code = (Resolve-Path 'src/appUpdate.cjs').Path
$setup = (Resolve-Path $Installer).Path

function Running { @(Get-Process 'Swarm Browser' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }) }
function Wait-Until($what, [scriptblock]$check) {
  for ($i = 0; $i -lt 180; $i++) { if (& $check) { return }; Start-Sleep 1 }
  throw "Never happened: $what"
}

function Update-Installed([bool]$open) {
  # Sets the file apart from the one the installer writes.
  (Get-Item $exe).CreationTime = [datetime]'2001-01-01'
  node -e "require(process.argv[1]).runInstaller(process.argv[2], { open: process.argv[3] === 'True' }).unref()" $code $setup $open
  if ($LASTEXITCODE -ne 0) { throw 'The installer did not start' }
  Wait-Until 'the installer is done' {
    -not (Get-Process 'Swarm-Browser-Setup' -ErrorAction SilentlyContinue) -and (Test-Path $exe) -and (Get-Item $exe).CreationTime.Year -ne 2001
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

$folder = Join-Path $env:RUNNER_TEMP 'portable'
New-Item -ItemType Directory -Force $folder | Out-Null
$own = Join-Path $folder 'Mine.exe'
Copy-Item $Portable $own
$launcher = Start-Process $own -PassThru
Wait-Until 'the portable app opens' { (Running).Count -gt 0 }
node -e "require(process.argv[1]).replace(process.argv[2], process.argv[3]).catch((error) => { console.error(error); process.exit(1) })" $code (Resolve-Path $Portable).Path $own
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $own) -or -not (Test-Path "$own.old")) { throw 'The portable app was not replaced' }
if ($launcher.HasExited) { throw 'The portable app was not running any more' }
Get-Process 'Swarm Browser' | Stop-Process -Force
Write-Host 'The portable app was replaced while open.'
