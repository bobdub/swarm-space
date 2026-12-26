#!/usr/bin/env bash
# Starts the emulated phone that android.yml tests on. It runs beside the build,
# and leaves phone-ready or phone-failed in RUNNER_TEMP when it is done.
set -euo pipefail
trap 'touch "$RUNNER_TEMP/phone-failed"' ERR

PATH="$ANDROID_HOME/platform-tools:$PATH"
# Said outright: the two tools below otherwise look in different places.
export ANDROID_AVD_HOME="$RUNNER_TEMP/avd"
mkdir -p "$ANDROID_AVD_HOME"
image="system-images;android-35;google_apis;x86_64"
sdk="$ANDROID_HOME/cmdline-tools/latest/bin"
yes | "$sdk/sdkmanager" --install "$image" emulator platform-tools > /dev/null || true
echo no | "$sdk/avdmanager" create avd -n phone -k "$image" -d pixel_6
nohup "$ANDROID_HOME/emulator/emulator" -avd phone -no-window -no-audio -no-boot-anim -no-snapshot \
  -gpu swiftshader_indirect -camera-back emulated -camera-front emulated -memory 4096 > "$RUNNER_TEMP/emulator.log" 2>&1 &
timeout 300 adb wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell dumpsys webviewupdate | grep -i current || true
touch "$RUNNER_TEMP/phone-ready"
