# TEMPORARY: finds out what QEMU does on this Windows, apart from the app. Not for keeping.
param([string]$Image = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms

$work = Join-Path $env:RUNNER_TEMP 'probe'
New-Item -ItemType Directory -Force $work | Out-Null
Expand-Archive -Path os/window/engine.zip -DestinationPath "$work\engine" -Force
$qemu = "$work\engine\qemu-system-x86_64.exe"
if (-not $Image) {
  $list = (Invoke-RestMethod https://github.com/bobdub/swarm-space/releases/download/swarmos/swarmos.json).list | ConvertFrom-Json
  $Image = "$work\image.iso"
  & curl.exe -fsSL -o $Image "https://github.com/bobdub/swarm-space/releases/download/swarmos/$($list.parts[0].name)"
}
$disk = "$work\disk.qcow2"
& "$work\engine\qemu-img.exe" convert -f raw -O qcow2 (Resolve-Path $Image).Path $disk
& "$work\engine\qemu-img.exe" resize $disk 64G | Out-Null
$cdb = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe' -ErrorAction SilentlyContinue
Write-Host "debugger: $($cdb.FullName)"
Get-ChildItem "$work\engine" -Recurse -Include 'SDL*.dll', '*gtk*.dll', 'ui-*.dll' | ForEach-Object { Write-Host "has $($_.FullName)" }

function Show([string]$name, [System.Drawing.Image]$image) {
  $small = [System.Drawing.Bitmap]::new($image, [int]($image.Width * 0.6), [int]($image.Height * 0.6))
  $memory = [IO.MemoryStream]::new()
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
  $how = [System.Drawing.Imaging.EncoderParameters]::new(1)
  $how.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, [long]55)
  $small.Save($memory, $codec, $how)
  $text = [Convert]::ToBase64String($memory.ToArray())
  for ($at = 0; $at -lt $text.Length; $at += 4000) { Write-Host "picture $name $($text.Substring($at, [Math]::Min(4000, $text.Length - $at)))" }
  $small.Dispose()
}

function Desktop([string]$name) {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $image = [System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
  $canvas = [System.Drawing.Graphics]::FromImage($image)
  $canvas.CopyFromScreen(0, 0, 0, 0, $image.Size)
  $canvas.Dispose()
  Show $name $image
  $image.Dispose()
}

function Try-It([string]$name, [string]$accel, [string]$display, [int]$port, [hashtable]$with = @{}) {
  Write-Host "=== $name`: $accel, $display, $($with.Keys | ForEach-Object { "$_=$($with[$_])" })"
  foreach ($key in $with.Keys) { Set-Item "env:$key" $with[$key] }
  $arguments = "-name probe -machine q35 -m 4096 -snapshot -drive if=virtio,format=qcow2,file=$disk -vga none -device virtio-vga,xres=800,yres=600 " +
    "-display $display -device qemu-xhci -device usb-tablet -nic user,model=virtio-net-pci -rtc base=utc -serial none -parallel none -monitor none " +
    "-qmp tcp:127.0.0.1:$port,server=on,wait=off -L $work\engine\share -no-user-config $accel"
  $machine = Start-Process -FilePath $qemu -ArgumentList $arguments -PassThru -RedirectStandardError "$work\$name.err" -RedirectStandardOutput "$work\$name.out"
  foreach ($key in $with.Keys) { Remove-Item "env:$key" }
  Start-Sleep -Seconds 5
  try {
    $link = [Net.Sockets.TcpClient]::new('127.0.0.1', $port)
    $stream = $link.GetStream()
    $stream.ReadTimeout = 8000
    $read = [IO.StreamReader]::new($stream)
    $write = [IO.StreamWriter]::new($stream)
    $write.AutoFlush = $true
    Write-Host "greeting: $($read.ReadLine())"
    $write.WriteLine('{"execute":"qmp_capabilities"}')
    [void]$read.ReadLine()
    foreach ($after in 20, 45, 70) {
      while (((Get-Date) - $machine.StartTime).TotalSeconds -lt $after) { Start-Sleep -Seconds 1 }
      $machine.Refresh()
      Write-Host "at $after s: exited $($machine.HasExited), cpu $([int]$machine.TotalProcessorTime.TotalSeconds) s, responding $($machine.Responding)"
      if ($machine.HasExited) { break }
      $write.WriteLine('{"execute":"query-status"}')
      while ($true) { $line = $read.ReadLine(); if ($line -match '"return"|"error"') { Write-Host "  $line"; break } }
    }
    $file = "$work\$name.png" -replace '\\', '/'
    $write.WriteLine("{`"execute`":`"screendump`",`"arguments`":{`"filename`":`"$file`",`"format`":`"png`"}}")
    while ($true) { $line = $read.ReadLine(); if ($line -match '"return"|"error"') { break } }
    $image = [System.Drawing.Image]::FromFile($file)
    Show "$name-screen" $image
    $image.Dispose()
    Write-Host "RESULT $name works"
  } catch {
    Write-Host "RESULT $name stuck: $("$_".Substring(0, [Math]::Min(120, "$_".Length)))"
    if ($cdb -and -not $machine.HasExited) {
      & $cdb.FullName -p $machine.Id -c '~*kc 25; qd' 2>&1 | Select-Object -Last 500 | ForEach-Object { Write-Host "  stack: $_" }
    }
  } finally {
    if ($display -ne 'none') { try { Desktop "$name-desktop" } catch { } }
    if (-not $machine.HasExited) { Stop-Process -Id $machine.Id -Force }
    Start-Sleep -Seconds 2
    Get-Content "$work\$name.err" -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "  stderr: $_" }
  }
}

Try-It 'whpx-sdl' '-smp 2 -accel whpx -cpu host' 'sdl,window-close=off' 4462
Try-It 'tcg-sdl' '-smp 2 -accel tcg,thread=multi -cpu Nehalem' 'sdl,window-close=off' 4461
Try-It 'whpx-sdl-software' '-smp 2 -accel whpx -cpu host' 'sdl,window-close=off' 4463 @{ SDL_RENDER_DRIVER = 'software' }
Try-It 'whpx-sdl-opengl' '-smp 2 -accel whpx -cpu host' 'sdl,window-close=off' 4464 @{ SDL_RENDER_DRIVER = 'opengl' }
Try-It 'whpx-sdl-paused' '-smp 2 -accel whpx -cpu host -S' 'sdl,window-close=off' 4465
Try-It 'whpx-gtk' '-smp 2 -accel whpx -cpu host' 'gtk' 4466
Try-It 'whpx-sdl-one' '-smp 1 -accel whpx -cpu host' 'sdl,window-close=off' 4467
exit 0
