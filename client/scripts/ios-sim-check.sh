#!/usr/bin/env bash
# GitHub#778: the iPhone / iPad app on the simulator. Run on a Mac with Xcode (CI: client.yml's `ios` job):
#   1. Tauri's Xcode project (src-tauri/gen/apple, generated here and never committed: tauri.conf.json is
#      its one source) and the app built for the Apple-silicon simulator
#   2. the built app carries the iOS bundle id (src-tauri/tauri.ios.conf.json), says it is one app for iPhone and
#      iPad (UIDeviceFamily 1 and 2) and answers export
#      compliance (ITSAppUsesNonExemptEncryption false, from src-tauri/Info.ios.plist) and has its icon built in
#      (Assets.car, CFBundleIconName AppIcon) — what App Store Connect checks on upload (GitHub#780)
#   3. one iPhone and one iPad simulator picked
#   4. on each in turn (booted, the app installed, checked, shut down) test/device/first-use.test.ts: sign in against the fake GitHub, read, 收件箱 shown (the
#      iPhone in the narrow layout, the full-screen iPad in the wide one); a second start finds the
#      sign-in in the keychain; the token is in no file of the app's data folder; then the icon number: never decided it
#      asks the person, not allowed it says so, allowed the system holds 收件箱's 待我处理, and a return from the
#      background reads at once (applesimutils sets the notification permission as a person would in Settings)
# A screenshot of each device is left in test-results/ios/ (best effort).
#
#   bash scripts/ios-sim-check.sh
set -euo pipefail
cd "$(dirname "$0")/.."
out="test-results/ios"
mkdir -p "$out"

echo "== 1. the Xcode project and the simulator build"
command -v xcodegen >/dev/null || brew install xcodegen
# permissions on the simulator as a person sets them in Settings (notifications: allowed / not), for the icon-number steps
# (Homebrew 6 loads a third-party formula only once trusted: this one formula, not its whole tap)
command -v applesimutils >/dev/null || { brew tap wix/brew && brew trust --formula wix/brew/applesimutils && brew install applesimutils; }
node scripts/build.mjs
if [ ! -d src-tauri/gen/apple ]; then
  npx tauri ios init --ci
  # the app's own icon on the home screen: the desktop icon's artwork, full-bleed and opaque for iOS
  # (build/icon-ios.png, scripts/icon.mjs; GitHub#780)
  npx tauri icon build/icon-ios.png
fi
npx tauri ios build --debug --target aarch64-sim --ci
app="$(find src-tauri/gen/apple/build -type d -name '*.app' -path '*sim*' | head -n1)"
[ -n "$app" ] || app="$(find src-tauri/gen/apple/build -type d -name '*.app' | head -n1)"
[ -n "$app" ] || { echo "❌ no .app under src-tauri/gen/apple/build"; find src-tauri/gen/apple/build -maxdepth 4 | head -50; exit 1; }
echo "built: $app"

echo "== 2. one app for iPhone and iPad, export compliance answered"
plist="$app/Info.plist"
bundle="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")"
family="$(/usr/libexec/PlistBuddy -c 'Print :UIDeviceFamily' "$plist" | tr -d ' ' | grep -E '^[0-9]+$' | sort | tr '\n' ' ')"
echo "bundle id: $bundle; device family: $family"
# GitHub#780: the iPhone / iPad app's own bundle id (src-tauri/tauri.ios.conf.json, merged by Tauri over tauri.conf.json for iOS only)
want_bundle="$(node -p "require('./src-tauri/tauri.ios.conf.json').identifier")"
[ "$bundle" = "$want_bundle" ] || { echo "❌ bundle id is $bundle, expected $want_bundle (src-tauri/tauri.ios.conf.json)"; exit 1; }
[ "$family" = "1 2 " ] || { echo "❌ UIDeviceFamily is [$family], expected iPhone (1) and iPad (2)"; exit 1; }
# GitHub#780: export compliance answered in the app itself (src-tauri/Info.ios.plist), or every App Store upload waits for it
crypto="$(/usr/libexec/PlistBuddy -c 'Print :ITSAppUsesNonExemptEncryption' "$plist" 2>/dev/null || echo missing)"
echo "ITSAppUsesNonExemptEncryption: $crypto"
[ "$crypto" = false ] || { echo "❌ ITSAppUsesNonExemptEncryption is [$crypto], expected false (src-tauri/Info.ios.plist)"; exit 1; }
# GitHub#780: the app icon compiled in (Assets.car) and named in Info.plist, as App Store Connect requires
icon="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconName' "$plist" 2>/dev/null || echo missing)"
echo "app icon: $icon; Assets.car: $([ -f "$app/Assets.car" ] && echo yes || echo no)"
[ "$icon" = AppIcon ] && [ -f "$app/Assets.car" ] || { echo "❌ the app icon is not built in (CFBundleIconName [$icon], Assets.car $([ -f "$app/Assets.car" ] && echo present || echo missing))"; exit 1; }

echo "== 3. which iPhone and iPad simulators"
pick() {
  # the newest available iOS runtime's first device whose name starts with $1
  xcrun simctl list devices available -j | node -e '
    const want = process.argv[1];
    const all = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    const runtimes = Object.keys(all).filter((r) => /SimRuntime\.iOS-/.test(r)).sort((a, b) => {
      const v = (r) => r.replace(/.*iOS-/, "").split("-").map(Number);
      const [x, y] = [v(a), v(b)];
      return (y[0] - x[0]) || ((y[1] || 0) - (x[1] || 0));
    });
    for (const r of runtimes) {
      const d = all[r].find((d) => d.isAvailable && d.name.startsWith(want));
      if (d) { console.log(d.udid); process.exit(0); }
    }
    process.exit(1);
  ' "$1"
}
iphone="$(pick iPhone)" || { echo "❌ no iPhone simulator"; xcrun simctl list devices available; exit 1; }
ipad="$(pick iPad)" || { echo "❌ no iPad simulator"; xcrun simctl list devices available; exit 1; }
trap 'xcrun simctl shutdown "$iphone" "$ipad" >/dev/null 2>&1 || true' EXIT

echo "== 4. first use, one device at a time"
# One simulator at a time: with both running, the CI Mac at times did not get the app going on one of them
# (white screen, nothing from the app) — each device boots, is checked and shuts down before the next.
rc=0
for pair in "$iphone=narrow" "$ipad=wide"; do
  d="${pair%%=*}"
  echo "-- $pair"
  xcrun simctl boot "$d" 2>/dev/null || true
  xcrun simctl bootstatus "$d" -b
  # a fresh install: no profile of an earlier run (a keychain entry may survive; with no profile trusting it the app deletes it)
  xcrun simctl uninstall "$d" "$bundle" >/dev/null 2>&1 || true
  xcrun simctl install "$d" "$app"
  one=0
  CAVIL_DEVICE=ios CAVIL_IOS_BUNDLE="$bundle" CAVIL_IOS_DEVICES="$pair" npx vitest run -c vitest.device.config.ts || one=$?
  # on a failure, the system's log of the app (what it said before it stopped; only the fake GitHub's token can appear)
  if [ "$one" != 0 ]; then
    rc="$one"
    xcrun simctl spawn "$d" log show --last 15m --style compact --predicate 'process == "Cavil Loop"' > "$out/$d.log" 2>&1 || true
    # a panic's own words first (GitHub#954): they are in this log only, often far above its end
    grep -A1 'panicked at' "$out/$d.log" | tail -n 9 || true
    tail -n 40 "$out/$d.log" || true
  fi
  # what the screen shows at the end (the app is started once more for it)
  xcrun simctl launch "$d" "$bundle" >/dev/null 2>&1 || true
  sleep 5
  xcrun simctl io "$d" screenshot "$out/$d.png" >/dev/null 2>&1 || true
  xcrun simctl terminate "$d" "$bundle" >/dev/null 2>&1 || true
  xcrun simctl shutdown "$d" >/dev/null 2>&1 || true
done
[ "$rc" = 0 ] && echo "✅ iPhone and iPad: signed in, read, 收件箱 shown; sign-in kept in the keychain, token in no file"
exit "$rc"
