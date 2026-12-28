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

function Try-It([string]$name, [string]$accel, [string]$display, [int]$port) {
  Write-Host "=== $name`: $accel, $display"
  $arguments = "-name probe -machine q35 -m 4096 -smp 2 -snapshot -drive if=virtio,format=qcow2,file=$disk -vga none -device virtio-vga,xres=800,yres=600 " +
    "-display $display -device qemu-xhci -device usb-tablet -nic user,model=virtio-net-pci -rtc base=utc -serial none -parallel none -monitor none " +
    "-qmp tcp:127.0.0.1:$port,server=on,wait=off -L $work\engine\share -no-user-config $accel"
  $machine = Start-Process -FilePath $qemu -ArgumentList $arguments -PassThru -RedirectStandardError "$work\$name.err" -RedirectStandardOutput "$work\$name.out"
  Start-Sleep -Seconds 5
  $say = $null
  try {
    $link = [Net.Sockets.TcpClient]::new('127.0.0.1', $port)
    $stream = $link.GetStream()
    $stream.ReadTimeout = 15000
    $read = [IO.StreamReader]::new($stream)
    $write = [IO.StreamWriter]::new($stream)
    $write.AutoFlush = $true
    Write-Host "greeting: $($read.ReadLine())"
    $say = {
      param($command)
      $clock = [Diagnostics.Stopwatch]::StartNew()
      $write.WriteLine($command)
      while ($true) {
        $line = $read.ReadLine()
        if ($line -match '"return"|"error"') { Write-Host "  $command -> $line ($($clock.ElapsedMilliseconds) ms)"; return $line }
        Write-Host "  event $line"
      }
    }
    [void](& $say '{"execute":"qmp_capabilities"}')
    foreach ($after in 40, 90, 150) {
      while (((Get-Date) - $machine.StartTime).TotalSeconds -lt $after) { Start-Sleep -Seconds 1 }
      $machine.Refresh()
      Write-Host "at $after s: exited $($machine.HasExited), cpu $([int]$machine.TotalProcessorTime.TotalSeconds) s, responding $($machine.Responding)"
      if ($machine.HasExited) { break }
      [void](& $say '{"execute":"query-status"}')
      $file = "$work\$name-$after.png" -replace '\\', '/'
      $answer = & $say "{`"execute`":`"screendump`",`"arguments`":{`"filename`":`"$file`",`"format`":`"png`"}}"
      if ($answer -match '"return"' -and (Test-Path $file)) {
        $image = [System.Drawing.Image]::FromFile($file)
        Show "$name-screen-$after" $image
        $image.Dispose()
      }
      if ($display -ne 'none') { Desktop "$name-desktop-$after" }
    }
  } catch {
    Write-Host "probe trouble: $_"
  } finally {
    if (-not $machine.HasExited) { Stop-Process -Id $machine.Id -Force }
    Start-Sleep -Seconds 2
    Get-Content "$work\$name.err" -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "  stderr: $_" }
  }
}

Try-It 'whpx-none' '-accel whpx -cpu host' 'none' 4461
Try-It 'whpx-sdl' '-accel whpx -cpu host' 'sdl,window-close=off' 4462
Try-It 'whpx-plain' '-accel whpx,kernel-irqchip=off -cpu Nehalem' 'none' 4463
exit 0
