#!/usr/bin/env bash
# The client's Mac packages, built and signed on a Mac of the maintainers' own instead of on GitHub
# Actions, and published to the same place in the same shape (GitHub Releases, latest.json).
#
# Why a Mac of our own: the Developer ID certificate stays in that Mac's keychain, never in a CI
# secret. codesign reaches the keychain only from the logged-in desktop session (over ssh it fails),
# so this runs as a launchd LaunchAgent in that session — a plain script, no AI.
#
# The hand-over with the Client workflow (.github/workflows/client.yml), one draft release per version:
#   Actions runs the tests and builds Windows, then leaves a draft `client/v<version>` on the tested
#   commit carrying the two Windows files (scripts/handover.mjs create). Installed apps never see a
#   draft. Each round here:
#     1. asks which draft waits for the Macs (scripts/handover.mjs waiting): a release before a
#        development build, of development builds only the highest
#     2. on that commit builds arm64 and x64, signed with the Developer ID and the hardened runtime,
#        notarized when the notary key is set up (skipped until then), each update package signed
#        with the update key; checks them (codesign, Gatekeeper, size, the dmg window and first open,
#        a real update of an installed app)
#     3. writes latest.json from every package (scripts/update-manifest.mjs) and publishes: a
#        development build through scripts/dev-release.mjs (fills the draft, publishes, keeps the
#        latest 10), a release through scripts/handover.mjs publish
#   Anything that fails leaves the draft handed over: files go in one at a time and the Windows files
#   are only checked, never sent again (dev-release.mjs putFiles, GitHub#826); the next round starts
#   over. A draft that waits too long — or lost its hand-over anyway — is reported by the nightly run
#   (client.yml, handover.mjs stale), together with what the Mac last said (below).
#
# What the Mac is doing, on GitHub (GitHub#826; format and reader in scripts/mac-status.mjs): every round
# rewrites the never-public draft release `client/mac-status` — "running" with each step it enters
# (picking the draft, checkout, each build, notarization, checks, publishing), then its result
# (done / nothing / skipped / failed), the step it is in or stopped at, the exit code, and the last
# 30 lines of its log with local paths and names taken out. A round
# that finds the previous one still running (its process alive) writes that, with when it started and
# the step it is in. Writing it is best effort: a round never fails because its status did not get
# through, so the nightly check calls an old status "not known", never "stopped". A round stops at
# the first command that fails (`set -e` really applies: the round runs as a process of its own).
# Notarization waits at most NOTARY_TIMEOUT_SECS (default 3600), then the round fails and the next
# one starts over.
#
# Disk: a build needs ~10 GB on the way (three Rust targets, the dmgs, the ipa). Once it holds the
# checkout lock, every round first removes this crate's own build units older than two days from every
# Rust target directory and keeps the last five ipa files (prune_target; again after each build), and
# each build drops the debug build's incremental data (a new version every build: never reused). Then,
# below MIN_FREE_GB free (default 12) on the disk of WORK_DIR, it removes the whole debug target (only
# the update check's test build uses it; rebuilt next time); still below, the round builds nothing,
# says so in the log and as a skipped status on GitHub, and the next round looks again. Free space
# that cannot be read means no check: the round goes on as it would without one.
#
# The scheduled job runs `mac-release.sh launch` (GitHub#826): the installed copy only fetches main
# into a bare clone of its own ($WORK_DIR/launcher: fetched, never checked out — the build checkout
# a running round uses is never touched), takes main's mac-release.sh and mac-status.mjs from it
# (`git show`) into $WORK_DIR/main/, checks them (bash -n, node --check) and runs that mac-release.sh
# `round`. So a change to this script reaches the Mac when it is merged; only a change to `launch`
# itself needs `install` again. Fetch or check fails → the copy from the last good fetch (the installed
# one before any), and the round's status says so. The launcher has a lock of its own, released before
# the round starts; the round then takes the checkout lock as before. Both locks are pid_lock (a link
# to the owner's pid; an owner that cannot be told is left alone, never taken over). `mac-release.sh round` run by hand runs that file.
#
# Then the iPhone / iPad app (GitHub#780), once IOS_* below are set, from what is out on GitHub (state
# on GitHub and App Store Connect only, scripts/app-store.mjs header):
#     4. asks which build App Store Connect lacks (app-store.mjs plan): of the highest public
#        development build and release, a release first
#     5. builds it on its commit for the App Store (tauri ios build --export-method app-store-connect,
#        signed with this Mac's Apple Distribution certificate, profiles through the API key), checks
#        the ipa (version, build number, iPhone + iPad, export compliance, signer) and uploads it
#        (altool, the same API key)
#     6. moves each processed build on (app-store.mjs advance): a development build into the
#        TestFlight group with the public link and to beta review, a release to App Store review;
#        Apple's refusals become an issue. With IOS_TESTFLIGHT=internal: only the development build,
#        into the internal group 「内部验证」, nothing submitted for review
#   A failure here never touches the desktop part, which is already out; the next round tries again.
#
# Local settings, never in the repository: a shell file at $CAVIL_MAC_RELEASE_CONF (default
# ~/.config/cavil-mac-release/config), mode 0600, read with `source`:
#   SIGNING_IDENTITY="Developer ID Application: …"      required
#   GITHUB_TOKEN_FILE=…   fine-grained token, this repository only, Contents: read and write   (round)
#   UPDATE_KEY_FILE=…     the update key (minisign secret key, what CI had as TAURI_SIGNING_PRIVATE_KEY)  (round)
#   UPDATE_KEY_PASSWORD_KEYCHAIN=…   its password: the service name of a generic password in this
#                         user's login keychain (preferred: not a file any process can read; the
#                         keychain opens only in the desktop session, where this runs)
#   UPDATE_KEY_PASSWORD_FILE=…   or its password in a file, when it has one
#   NOTARY_KEY_FILE=… NOTARY_KEY_ID=… NOTARY_ISSUER=…   App Store Connect API key: all three, or none (= no notarization)
#                         The iPhone / iPad steps use the same key: it needs the App Manager role then
#   IOS_TEAM_ID=…         the Apple Developer team (10 characters)                         ┐ both, or neither (= no iPhone /
#   IOS_APP_ID=…          the app's Apple ID in App Store Connect (a number)                ┘ iPad); they need the NOTARY_KEY_*
#                         (the external TestFlight group 「公开链接」 is found, or created, by app-store.mjs)
#   IOS_TESTFLIGHT=internal | public   required with IOS_*: internal = the team only (development builds
#                         into the internal TestFlight group 「内部验证」, made by the maintainer; no public
#                         link, no review of any kind, releases not uploaded at all); public = the two
#                         channels above. Unset = the iPhone / iPad part is skipped (said every round),
#                         so the three lines can be written in any order and no round ever goes public
#                         by default; app-store.mjs refuses to run without it too (an older copy of this
#                         script, which does not pass it, cannot go public either)
#                         GITHUB_TOKEN_FILE's token then also needs Issues: read and write (Apple's refusals)
#   WORK_DIR=…            checkout, logs, state (default ~/.local/share/cavil-mac-release)
#   DMGBUILD_BIN=…        directory holding dmgbuild, when it is not on PATH
#   QUIET_HOURS=HH:MM-HH:MM   no new round starts in this window (the Mac's other scheduled jobs)
#   YIELD_TO="label …"    launchd jobs of this user that build too: while one of them runs, no new
#                         round starts (the next one tries again), so two builds never share the Mac
#   INTERVAL=600          seconds between rounds (install)
#   NOTARY_TIMEOUT_SECS=3600   the longest one notarization may wait
#   MIN_FREE_GB=12        below this many GB free (after the clean-up above) a round builds nothing
# Every secret file must be mode 0600 and owned by this user, or nothing starts. No secret is ever
# printed: the token reaches only the publish step (never npm ci or the build), the update key only
# the build step.
#
#   mac-release.sh launch                         main's script, then one round (what launchd runs)
#   mac-release.sh round                          one round with this very file
#   mac-release.sh build <commit> [<version>]     build, sign and check one commit; publishes nothing
#                                                 (no update key set up: a throw-away one is used)
#   mac-release.sh ios-build <commit> [<X.Y.Z> <n>]   build, sign and check the App Store ipa of one
#                                                 commit; uploads nothing (default: its client version, n = its commit count)
#   mac-release.sh install | uninstall            the LaunchAgent (mac-release.plist.template)
#   mac-release.sh status                         the last rounds
#   mac-release.sh verify <dmg>…                  codesign / Gatekeeper report of built dmgs
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATUS_JS="$here/mac-status.mjs"
LABEL=dev.gigle.cavil-mac-release
CONF="${CAVIL_MAC_RELEASE_CONF:-$HOME/.config/cavil-mac-release/config}"
REPO=GigleAI/cavil-loop
ARCHES=(arm64 x64)
export PATH="$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

say() { printf '%s %s\n' "$(date '+%F %T')" "$*"; }
die() { say "❌ $*"; exit 1; }

# A secret file: there, this user's, 0600. Never read into the log.
secret_ok() {
  local f="$1" what="$2"
  [ -n "$f" ] || die "$what: not set in $CONF"
  [ -f "$f" ] || die "$what: $f does not exist"
  [ "$(stat -f %u "$f")" = "$(id -u)" ] || die "$what: $f is not owned by $(id -un)"
  [ "$(stat -f %Lp "$f")" = 600 ] || die "$what: $f must be mode 0600 (chmod 600 '$f')"
}

load_conf() {
  [ -f "$CONF" ] || die "no settings file $CONF (see the header of $0)"
  secret_ok "$CONF" "settings file"
  # shellcheck disable=SC1090
  source "$CONF"
  : "${SIGNING_IDENTITY:?SIGNING_IDENTITY is not set in $CONF}"
  WORK_DIR="${WORK_DIR:-$HOME/.local/share/cavil-mac-release}"
  ROUND_INFO="$WORK_DIR/round.info"
  INTERVAL="${INTERVAL:-600}"
  NOTARY_TIMEOUT_SECS="${NOTARY_TIMEOUT_SECS:-3600}"
  [[ "$NOTARY_TIMEOUT_SECS" =~ ^[1-9][0-9]*$ ]] || die "NOTARY_TIMEOUT_SECS is a number of seconds, not: $NOTARY_TIMEOUT_SECS"
  [ -n "${DMGBUILD_BIN:-}" ] && export PATH="$DMGBUILD_BIN:$PATH"
  NOTARIZE=false
  if [ -n "${NOTARY_KEY_FILE:-}${NOTARY_KEY_ID:-}${NOTARY_ISSUER:-}" ]; then
    [ -n "${NOTARY_KEY_FILE:-}" ] && [ -n "${NOTARY_KEY_ID:-}" ] && [ -n "${NOTARY_ISSUER:-}" ] || die "notarization needs all three of NOTARY_KEY_FILE, NOTARY_KEY_ID, NOTARY_ISSUER"
    secret_ok "$NOTARY_KEY_FILE" "NOTARY_KEY_FILE"
    NOTARIZE=true
  fi
  IOS=false
  IOS_OFF="not set up (IOS_* in $CONF)"
  if [ -n "${IOS_TEAM_ID:-}${IOS_APP_ID:-}" ]; then
    [ -n "${IOS_TEAM_ID:-}" ] && [ -n "${IOS_APP_ID:-}" ] || die "iPhone / iPad needs both IOS_TEAM_ID and IOS_APP_ID"
    [ "$NOTARIZE" = true ] || die "iPhone / iPad needs the App Store Connect key (NOTARY_KEY_FILE, NOTARY_KEY_ID, NOTARY_ISSUER)"
    case "${IOS_TESTFLIGHT:-}" in
      public|internal) IOS=true ;;
      # never public by default: a half-written switch to internal must not go out to everyone
      '') IOS_OFF="IOS_TESTFLIGHT not set in $CONF (internal or public)" ;;
      *) die "IOS_TESTFLIGHT is internal or public, not: ${IOS_TESTFLIGHT}" ;;
    esac
  fi
  mkdir -p "$WORK_DIR/log"
}

in_quiet_hours() {
  [ -n "${QUIET_HOURS:-}" ] || return 1
  local from="${QUIET_HOURS%-*}" to="${QUIET_HOURS#*-}" now
  now="$(date +%H:%M)"
  if [[ "$from" < "$to" ]]; then [[ ! "$now" < "$from" && "$now" < "$to" ]]; else [[ ! "$now" < "$from" || "$now" < "$to" ]]; fi
}

# Another build on this Mac running now (YIELD_TO)? → its label, or nothing.
busy_job() {
  local l
  for l in ${YIELD_TO:-}; do
    launchctl print "gui/$(id -u)/$l" 2>/dev/null | grep -q '^[[:space:]]*state = running' && { echo "$l"; return 0; }
  done
  return 1
}

# Every build stamps a new version, and the version is part of the hash cargo puts on this crate's own
# units, so each build adds a new set to every target directory (target/<profile> and
# target/<triple>/<profile>; ~50 MB a set in release, ~130 MB in debug). Cargo never removes the old
# ones: 100+ sets per target within a week. Where a unit lives depends on cargo's version:
#   up to 1.99   build/cavil-loop-client-<hash>, .fingerprint/cavil-loop-client-<hash>,
#                deps/{lib,}cavil_loop_client{,_lib}-<hash>.*
#   1.100 on     build/cavil-loop-client/<hash>/ (out/, fingerprint/ and the rest inside)
# Both are removed when older than two days; other crates' units stay (they are reused), and a unit
# removed too early is only rebuilt.
prune_target() {
  local p
  for p in "$WORK_DIR/repo/client/src-tauri/target"/*/ "$WORK_DIR/repo/client/src-tauri/target"/*/*/; do
    [ -d "${p}build" ] || continue
    find "${p}build" "${p}.fingerprint" -mindepth 1 -maxdepth 1 -name 'cavil-loop-client-*' -mtime +2 -exec rm -rf {} + 2>/dev/null || true
    find "${p}deps" -mindepth 1 -maxdepth 1 \( -name 'cavil_loop_client-*' -o -name 'cavil_loop_client_lib-*' -o -name 'libcavil_loop_client_lib-*' \) \
      -mtime +2 -exec rm -rf {} + 2>/dev/null || true
    find "${p}build/cavil-loop-client" -mindepth 1 -maxdepth 1 -type d -mtime +2 -exec rm -rf {} + 2>/dev/null || true
  done
  # the ipa copies: the last five (no ipa yet: ls fails, and under pipefail that must not end the round)
  { ls -t "$WORK_DIR/ios"/*.ipa 2>/dev/null || true; } | tail -n +6 | while read -r f; do rm -f "$f"; done
  return 0
}

# Free space on the disk the checkout is on, in whole GB (POSIX df, so the same on any system).
# Prints nothing when it cannot be read: the guard in round() then lets the round go as before.
free_gb() { df -Pk "$WORK_DIR" 2>/dev/null | awk 'NR==2 && $4 ~ /^[0-9]+$/ {print int($4 / 1048576)}' || true; }

# The checkout this builds from: a clone of its own, put on exactly <commit>, nothing else left in it.
checkout() {
  local sha="$1" repo="$WORK_DIR/repo"
  [ -d "$repo/.git" ] || git clone -q "https://github.com/$REPO.git" "$repo"
  # every branch: a draft's commit is on main, a commit given to `build` may be on any branch
  git -C "$repo" fetch -q --tags --force --prune origin '+refs/heads/*:refs/remotes/origin/*'
  git -C "$repo" cat-file -e "$sha^{commit}" 2>/dev/null || git -C "$repo" fetch -q origin "$sha"
  git -C "$repo" checkout -q --force --detach "$sha"
  # the Rust build cache stays (minutes saved per build); everything else is rebuilt
  git -C "$repo" clean -q -ffdx -e client/src-tauri/target
  CLIENT="$repo/client"
}

# Everything the Tauri bundler is told beyond tauri.conf.json: the signing identity, and the update
# package with the public key that verifies it.
bundle_conf() {
  node -e 'console.log(JSON.stringify({ bundle: { createUpdaterArtifacts: true, macOS: { signingIdentity: process.argv[1] } }, plugins: { updater: { pubkey: process.argv[2] } } }))' "$SIGNING_IDENTITY" "$1"
}

# Run "$@" for at most $1 seconds: past that it is sent TERM (exit 143). macOS has no timeout(1).
limited() {
  local secs="$1" pid w rc=0
  shift
  "$@" &
  pid=$!
  # the watchdog keeps no stdout of the caller open
  ( trap 'kill "$s" 2>/dev/null; exit 0' TERM; sleep "$secs" & s=$!; wait "$s"; kill -TERM "$pid" 2>/dev/null ) >/dev/null 2>&1 &
  w=$!
  wait "$pid" || rc=$?
  kill "$w" 2>/dev/null || true
  wait "$w" 2>/dev/null || true
  return "$rc"
}

# Notarize and staple a dmg (the app inside was notarized by the bundler, APPLE_API_* below).
notarize() {
  [ "$NOTARIZE" = true ] || { say "⏭ notarization not set up (no NOTARY_KEY_*): skipped"; return 0; }
  # the verdict is read, never the exit code: `submit --wait` can exit 0 on an Invalid submission
  local out rc=0
  step "公证 $(basename "$1")"
  # into a file, not $(…): a helper notarytool started could keep a pipe open past the limit
  limited "$NOTARY_TIMEOUT_SECS" xcrun notarytool submit "$1" --key "$NOTARY_KEY_FILE" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER" --wait >"$WORK_DIR/notary.out" 2>&1 || rc=$?
  out="$(cat "$WORK_DIR/notary.out")"
  printf '%s\n' "$out"
  [ "$rc" != 143 ] || die "notarization of $(basename "$1") waited longer than ${NOTARY_TIMEOUT_SECS}s: stopped; the next round starts over"
  grep -qE '^[[:space:]]*status: Accepted[[:space:]]*$' <<<"$out" || die "notarization of $(basename "$1") was not accepted (see above; xcrun notarytool log <id> tells why)"
  xcrun stapler staple "$1"
  xcrun stapler validate "$1"
}

# Build, sign and check both Macs of <commit> as <version> into $OUT. $1 = commit, $2 = version,
# $3 = "real" (the update key) | "throwaway".
build_all() {
  local sha="$1" version="$2" keymode="$3"
  checkout "$sha"
  cd "$CLIENT"
  npm ci --no-audit --no-fund >/dev/null
  if [[ "$version" == *-dev.* ]]; then node scripts/dev-version.mjs --set "$version"; else node scripts/release-version.mjs write "$version"; fi
  local pub keyfile pass=""
  if [ "$keymode" = real ]; then
    secret_ok "${UPDATE_KEY_FILE:-}" UPDATE_KEY_FILE
    keyfile="$UPDATE_KEY_FILE"
    if [ -n "${UPDATE_KEY_PASSWORD_KEYCHAIN:-}" ]; then
      pass="$(security find-generic-password -s "$UPDATE_KEY_PASSWORD_KEYCHAIN" -w)" || die "no password '$UPDATE_KEY_PASSWORD_KEYCHAIN' in the login keychain (or it is locked)"
    elif [ -n "${UPDATE_KEY_PASSWORD_FILE:-}" ]; then
      secret_ok "$UPDATE_KEY_PASSWORD_FILE" UPDATE_KEY_PASSWORD_FILE; pass="$(cat "$UPDATE_KEY_PASSWORD_FILE")"
    fi
    pub="$(node -p "require('./src-tauri/tauri.conf.json').plugins.updater.pubkey")"
    [ -n "$pub" ] || die "plugins.updater.pubkey in tauri.conf.json is empty"
  else
    keyfile="$WORK_DIR/throwaway-update.key"
    rm -f "$keyfile" "$keyfile.pub"
    npx tauri signer generate --ci -p "" -w "$keyfile" >/dev/null
    pub="$(cat "$keyfile.pub")"
  fi
  local conf
  conf="$(bundle_conf "$pub")"
  printf '%s' "$conf" > "$WORK_DIR/update-conf.json"
  rm -rf release && mkdir -p release
  local arch triple dir app
  for arch in "${ARCHES[@]}"; do
    triple="$([ "$arch" = arm64 ] && echo aarch64-apple-darwin || echo x86_64-apple-darwin)"
    step "构建 $arch"
    say "== $arch: build and sign ($triple)"
    (
      export TAURI_SIGNING_PRIVATE_KEY="$keyfile" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$pass"
      if [ "$NOTARIZE" = true ]; then export APPLE_API_KEY="$NOTARY_KEY_ID" APPLE_API_ISSUER="$NOTARY_ISSUER" APPLE_API_KEY_PATH="$NOTARY_KEY_FILE"; fi
      npx tauri build --bundles app --target "$triple" --config "$conf"
    )
    dir="src-tauri/target/$triple/release/bundle/macos"
    app="$dir/Cavil Loop.app"
    node scripts/update-manifest.mjs --verify "$app.tar.gz" "$app.tar.gz.sig" --conf "$WORK_DIR/update-conf.json"
    node scripts/make-dmg.mjs --arch "$arch" --app "$app"
    codesign --force --sign "$SIGNING_IDENTITY" --timestamp "release/Cavil-Loop-$version-$arch.dmg"
    notarize "release/Cavil-Loop-$version-$arch.dmg"
    for ext in tar.gz tar.gz.sig; do cp "$app.$ext" "release/Cavil-Loop-$version-$arch.app.$ext"; done
  done
  step "检查"
  say "== checks"
  node scripts/size-gate.mjs release/*.dmg --expect arm64,x64
  node scripts/size-gate.mjs release/*.app.tar.gz --expect arm64,x64
  verify release/*.dmg
  # no window screenshot: scripting Finder asks for a permission nobody is there to grant
  for arch in "${ARCHES[@]}"; do
    CAVIL_EXPECT_SIGNER="$SIGNING_IDENTITY" CAVIL_EXPECT_NOTARIZED="$NOTARIZE" \
      bash scripts/mac-open-check.sh "release/Cavil-Loop-$version-$arch.dmg"
  done
  # a real update of an installed app, as CI did (a test build of its own, ad-hoc signed)
  (
    export TAURI_SIGNING_PRIVATE_KEY="" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" CARGO_INCREMENTAL=0
    npx tauri build --debug --bundles app --features update-test
  )
  bash scripts/mac-update-check.sh "src-tauri/target/debug/bundle/macos/Cavil Loop.app"
  # a new version every build: incremental data is never reused, only grows (3+ GB)
  rm -rf src-tauri/target/debug/incremental
  prune_target
  # the version files were stamped for this build only
  git checkout -q -- .
  OUT="$CLIENT/release"
}

# What a maintainer wants to see of a signed dmg: who signed the app, hardened runtime, Gatekeeper.
verify() {
  local dmg mnt app
  for dmg in "$@"; do
    mnt="$(mktemp -d)"
    hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$dmg" >/dev/null
    app="$(find "$mnt" -maxdepth 1 -name '*.app' | head -n1)"
    echo "--- $(basename "$dmg")"
    codesign --verify --deep --strict --verbose=2 "$app" 2>&1 | sed 's/^/  /'
    codesign -dvv "$app" 2>&1 | grep -E '^(Authority|TeamIdentifier|Timestamp|CodeDirectory)' | sed 's/^/  /'
    lipo -archs "$app/Contents/MacOS/Cavil Loop" | sed 's/^/  archs: /'
    spctl --assess --type execute -vv "$app" 2>&1 | sed 's/^/  spctl app: /' || true
    codesign --verify --verbose=2 "$dmg" 2>&1 | sed 's/^/  dmg: /'
    spctl --assess --type open --context context:primary-signature -vv "$dmg" 2>&1 | sed 's/^/  spctl dmg: /' || true
    hdiutil detach "$mnt" -quiet || true
  done
}

# A lock held by one process of this script (GitHub#826, PR #828 review rounds 1–2): a symbolic link
# whose target is the holder's pid, made in one step (`ln -s`), so this script never makes a lock
# without an owner. Before an existing lock is taken over, its owner is judged (lock_judge) three ways,
# and only a certain answer acts:
#   held     the owner is a live process whose command line names mac-release.sh → leave it
#   stale    certainly nobody's: an owner that is not a positive number (this script only ever
#            writes $$ there), a process the system says does not exist ("No such process"), a live
#            process that is some other program (a pid handed on after a crash), or the directory an
#            earlier script made (mkdir, then the pid file) left without a pid file for over a minute
#            — the earlier script wrote it right after; a crash in between left it empty for ever
#   unknown  anything not read for certain: the link or the pid file unreadable, `kill -0` failing for
#            any other reason (another user's process), `ps` failing or answering nothing, an empty
#            old-style lock younger than a minute → leave it, take nothing, say why (LOCK_WHY)
# A stale lock is removed only while it is still the very thing that was judged, then taken once more.
# Two launches of the same launchd job never overlap, so the window between judging and removing
# only matters for a hand-run build started in that instant.
# → 0 taken, 1 held by a live owner (its pid in LOCK_OWNER), 2 not known (the reason in LOCK_WHY).
LOCK_OWNER="" LOCK_WHY="" LOCK_SEEN=""
lock_judge() {   # → 0 held, 1 unknown, 2 stale, 3 there is no lock (any more)
  local lock="$1" p out err
  LOCK_OWNER="" LOCK_WHY="" LOCK_SEEN=""
  if [ -L "$lock" ]; then
    if ! p="$(readlink "$lock" 2>/dev/null)"; then
      [ -L "$lock" ] || return 3
      LOCK_WHY="锁读不出"; return 1
    fi
    LOCK_SEEN="$p"
  elif [ -d "$lock" ]; then
    if [ -e "$lock/pid" ]; then
      p="$(cat "$lock/pid" 2>/dev/null)" || { LOCK_WHY="旧式锁里的主人编号读不出"; return 1; }
    elif [ -n "$(find "$lock" -maxdepth 0 -mmin +1 2>/dev/null)" ]; then
      return 2
    else
      [ -d "$lock" ] || return 3
      LOCK_WHY="旧式锁里还没有主人编号，建好还不到一分钟"; return 1
    fi
  elif [ -e "$lock" ]; then
    LOCK_WHY="锁的位置上是别的文件"; return 1
  else
    return 3
  fi
  [[ "$p" =~ ^[1-9][0-9]*$ ]] || return 2
  LOCK_OWNER="$p"
  if ! err="$(kill -0 "$p" 2>&1)"; then
    case "$err" in *"No such process"*) return 2 ;; esac
    LOCK_WHY="确认不了进程 ${p} 还在不在（${err}）"; return 1
  fi
  out="$(ps -p "$p" -o command= 2>/dev/null)" || out=""
  [ -n "$out" ] || { LOCK_WHY="进程 ${p} 还在，但读不出它是什么程序"; return 1; }
  case "$out" in *mac-release.sh*) return 0 ;; esac
  return 2
}
pid_lock() {
  local lock="$1" v try
  for try in 1 2 3; do
    if [ ! -d "$lock" ] || [ -L "$lock" ]; then
      # never `ln -s` onto a directory: it would make the link inside it, and "succeed"
      ln -s "$$" "$lock" 2>/dev/null && return 0
    fi
    v=0; lock_judge "$lock" || v=$?
    case "$v" in
      0) return 1 ;;
      1) return 2 ;;
      2) if [ -L "$lock" ]; then [ "$(readlink "$lock" 2>/dev/null)" != "$LOCK_SEEN" ] || rm -f "$lock"
         else rm -rf "$lock"; fi ;;
    esac
  done
  LOCK_WHY="锁刚被别的进程换掉，这一轮不抢"
  return 2
}

# The one lock on the checkout: a round and a hand-run build never share it (each switches it to
# another commit). → as pid_lock: 0 taken (removed on exit), 1 another one holds it, 2 not known.
take_lock() {
  local lock="$WORK_DIR/round.lock"
  pid_lock "$lock" || return $?
  LOCK="$lock"
  # expanded now: the EXIT trap runs after this function's locals are gone
  # shellcheck disable=SC2064
  trap "rm -f '$lock' '$ROUND_INFO'" EXIT
}

# ---- what this Mac is doing, on GitHub (GitHub#826; the header, scripts/mac-status.mjs) ----------

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
LOCK="" STEP="" ROUND_STARTED="" ROUND_VERSION="" ROUND_SHA="" ROUND_RESULT=done

# Where the round is now: next to the lock ($ROUND_INFO, for the next round to read) and, in a round,
# on GitHub — so a Mac that goes away mid-build leaves the step it was in.
step() {
  STEP="$1"
  [ -z "$LOCK" ] || printf 'started=%s\nstep=%s\nversion=%s\nsha=%s\n' "$ROUND_STARTED" "$STEP" "$ROUND_VERSION" "$ROUND_SHA" > "$ROUND_INFO" 2>/dev/null || true
  [ -z "$ROUND_STARTED" ] || status running
}

# Write the status: $1 = state, the rest passed on (mac-status.mjs write). Never fails the round.
status() {
  local state="$1"
  shift
  [ -f "$STATUS_JS" ] || { say "⚠️ no mac-status.mjs next to $0: the Mac's status on GitHub is not written"; return 0; }
  local a=(write --repo "$REPO" --state "$state")
  [ -z "$STEP" ] || a+=(--step "$STEP")
  [ -z "$ROUND_STARTED" ] || a+=(--started "$ROUND_STARTED")
  [ -z "$ROUND_VERSION" ] || a+=(--version "$ROUND_VERSION")
  [ -z "$ROUND_SHA" ] || a+=(--sha "$ROUND_SHA")
  [ -z "${CAVIL_MAC_LAUNCH_NOTE:-}" ] || a+=(--note "$CAVIL_MAC_LAUNCH_NOTE")
  GH_TOKEN="$(cat "$GITHUB_TOKEN_FILE" 2>/dev/null)" node "$STATUS_JS" "${a[@]}" "$@" || say "⚠️ the Mac's status was not written to GitHub (the round goes on)"
}

# The end of a round that held the lock: its result, then the lock goes.
round_end() {
  local rc="$1"
  trap - EXIT
  if [ "$rc" = 0 ]; then status "$ROUND_RESULT" --ended "$(now)"
  else status failed --ended "$(now)" --exit "$rc" --log-file "${ROUND_LOG:-/dev/null}" --work "$WORK_DIR"; fi
  rm -f "$LOCK" "$ROUND_INFO"
  exit "$rc"
}

# One round: the desktop part, then the iPhone / iPad part.
round() {
  load_conf
  secret_ok "${GITHUB_TOKEN_FILE:-}" GITHUB_TOKEN_FILE
  if in_quiet_hours; then say "⏭ quiet hours ($QUIET_HOURS)"; status skipped --note "安静时段 $QUIET_HOURS"; return 0; fi
  local busy
  if busy="$(busy_job)"; then say "⏭ $busy is building: this round yields"; status skipped --note "本机另一个构建任务在跑，这一轮让出"; return 0; fi
  # one at a time (launchd starts the next round on time even if this one, or a hand-run build, still goes)
  local got=0
  take_lock || got=$?
  if [ "$got" = 2 ]; then
    # who holds the checkout cannot be told: the lock and the checkout stay as they are
    say "⏭ the checkout lock is not ours and its owner cannot be told (${LOCK_WHY}): left as it is"
    CAVIL_MAC_LAUNCH_NOTE="${CAVIL_MAC_LAUNCH_NOTE:+${CAVIL_MAC_LAUNCH_NOTE}；}构建锁的主人确认不了（${LOCK_WHY}），锁和构建目录原样保留" status skipped
    return 0
  fi
  if [ "$got" != 0 ]; then
    say "⏭ a round or a build is still going"
    # what that round wrote into the lock: when it started, the step it is in
    local k v
    while IFS='=' read -r k v; do
      case "$k" in started) ROUND_STARTED="$v" ;; step) STEP="$v" ;; version) ROUND_VERSION="$v" ;; sha) ROUND_SHA="$v" ;; esac
    done < "$ROUND_INFO" 2>/dev/null || true
    [ -n "$ROUND_STARTED" ] || STEP="手动构建，或读不出的一轮"
    status running --seen "$(now)"
    return 0
  fi
  # a build needs ~10 GB on the way (three Rust targets, dmgs, the ipa); below that it fails halfway
  # (free space not readable → no guard: the round goes as before)
  prune_target
  local gb
  gb="$(free_gb)"
  if [ -n "$gb" ] && [ "$gb" -lt "${MIN_FREE_GB:-12}" ]; then
    rm -rf "$WORK_DIR/repo/client/src-tauri/target/debug"
    gb="$(free_gb)"
    if [ -n "$gb" ] && [ "$gb" -lt "${MIN_FREE_GB:-12}" ]; then
      say "⏭ only $gb GB free (< ${MIN_FREE_GB:-12}): this round waits"
      status skipped --note "磁盘只剩 ${gb} GB（不到 ${MIN_FREE_GB:-12} GB），这一轮不构建"
      return 0
    fi
  fi
  ROUND_STARTED="$(now)"
  trap 'round_end $?' EXIT
  trap 'exit 143' TERM INT
  step "选草稿"
  desktop_round
  ios_round
}

# The desktop part of a round: the draft waiting for the Macs, built, checked, published.
desktop_round() {
  local job
  # handover.mjs reads the release list (drafts are visible only to a token that can write)
  checkout origin/main
  job="$(GH_TOKEN="$(cat "$GITHUB_TOKEN_FILE")" node "$CLIENT/scripts/handover.mjs" waiting --repo "$REPO")"
  [ "$job" != null ] || { say "nothing waits for the Macs"; ROUND_RESULT=nothing; return 0; }
  local tag version sha channel
  tag="$(node -p 'JSON.parse(process.argv[1]).tag' "$job")"
  version="$(node -p 'JSON.parse(process.argv[1]).version' "$job")"
  sha="$(node -p 'JSON.parse(process.argv[1]).sha' "$job")"
  channel="$(node -p 'JSON.parse(process.argv[1]).channel' "$job")"
  say "== $tag ($channel) on $sha"
  ROUND_VERSION="$version" ROUND_SHA="$sha"
  step "检出"
  build_all "$sha" "$version" real
  step "取交接文件并发布"
  cd "$CLIENT"
  (
    export GH_TOKEN
    GH_TOKEN="$(cat "$GITHUB_TOKEN_FILE")"
    # the Windows files and the page's text, from the draft itself
    node scripts/handover.mjs fetch --repo "$REPO" --tag "$tag" --dir "$OUT" --notes-out "$WORK_DIR/notes.md"
    if [ "$channel" = dev ]; then
      node scripts/update-manifest.mjs --channel dev --version "$version" --dir "$OUT" --conf src-tauri/tauri.conf.json --notes "$WORK_DIR/notes.md" --out "$OUT/latest.json"
      node scripts/dev-release.mjs --version "$version" --sha "$sha" --dir "$OUT" --notes-file "$WORK_DIR/notes.md" --keep 10 --repo "$REPO"
    else
      node scripts/update-manifest.mjs --version "$version" --dir "$OUT" --conf src-tauri/tauri.conf.json --notes RELEASE_NOTES.md --out "$OUT/latest.json"
      node scripts/handover.mjs publish --repo "$REPO" --tag "$tag" --sha "$sha" --dir "$OUT"
    fi
  )
  say "✅ $tag published: https://github.com/$REPO/releases/tag/$tag"
  ROUND_RESULT=done
}

# ---- iPhone / iPad (GitHub#780) ----------------------------------------------------------------

# app-store.mjs with the App Store Connect key and the GitHub token; nothing secret on its command line.
asc() {
  GH_TOKEN="$(cat "$GITHUB_TOKEN_FILE")" ASC_KEY_FILE="$NOTARY_KEY_FILE" ASC_KEY_ID="$NOTARY_KEY_ID" ASC_ISSUER="$NOTARY_ISSUER" \
    ASC_APP_ID="$IOS_APP_ID" ASC_TESTFLIGHT="$IOS_TESTFLIGHT" node "$CLIENT/scripts/app-store.mjs" "$@" --repo "$REPO" --git "$WORK_DIR/repo"
}

# Build, sign and check the App Store ipa of <commit> as version <X.Y.Z>, build number <n>, into $IPA.
ios_build() {
  local sha="$1" short="$2" n="$3"
  checkout "$sha"
  cd "$CLIENT"
  # the same mark as app-store.mjs IOS_MARKER: the iOS bundle id came with the export-compliance answer
  [ -f src-tauri/tauri.ios.conf.json ] || die "$sha has no src-tauri/tauri.ios.conf.json: too old for the App Store"
  npm ci --no-audit --no-fund >/dev/null
  # the App Store takes X.Y.Z only; a development build goes on the train of the release it leads to
  node scripts/release-version.mjs write "$short"
  npx tauri ios init --ci
  # the iOS icon: the desktop artwork full-bleed and opaque (scripts/icon.mjs); App Store Connect refuses transparency
  npx tauri icon build/icon-ios.png
  say "== iOS: build and sign $short ($n)"
  (
    export APPLE_DEVELOPMENT_TEAM="$IOS_TEAM_ID" APPLE_API_KEY="$NOTARY_KEY_ID" APPLE_API_ISSUER="$NOTARY_ISSUER" APPLE_API_KEY_PATH="$NOTARY_KEY_FILE"
    npx tauri ios build --export-method app-store-connect --ci --config "{\"bundle\":{\"iOS\":{\"bundleVersion\":\"$n\"}}}"
  )
  local ipa
  ipa="$(find src-tauri/gen/apple/build -name '*.ipa' | head -n1)"
  [ -n "$ipa" ] || die "no .ipa under src-tauri/gen/apple/build"
  mkdir -p "$WORK_DIR/ios"
  IPA="$WORK_DIR/ios/Cavil-Loop-$short-$n.ipa"
  cp "$ipa" "$IPA"
  ios_check "$IPA" "$short" "$n"
  git checkout -q -- .
}

# What App Store Connect would refuse, checked before the upload: the bundle id, version and build number, the icon, one app for
# iPhone and iPad, export compliance answered, signed for distribution by this team.
ios_check() {
  local ipa="$1" short="$2" n="$3" tmp plist got
  tmp="$(mktemp -d)"
  unzip -q "$ipa" -d "$tmp"
  local app
  app="$(find "$tmp/Payload" -maxdepth 1 -name '*.app' | head -n1)"
  [ -n "$app" ] || { rm -rf "$tmp"; die "no Payload/*.app in $ipa"; }
  plist="$app/Info.plist"
  local want
  want="$(node -p "require('$CLIENT/src-tauri/tauri.ios.conf.json').identifier")"
  got="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")"
  [ "$got" = "$want" ] || { rm -rf "$tmp"; die "ipa bundle id is $got, expected $want (src-tauri/tauri.ios.conf.json)"; }
  got="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist")"
  [ "$got" = "$short" ] || { rm -rf "$tmp"; die "ipa version is $got, expected $short"; }
  got="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist")"
  [ "$got" = "$n" ] || { rm -rf "$tmp"; die "ipa build number is $got, expected $n"; }
  got="$(/usr/libexec/PlistBuddy -c 'Print :UIDeviceFamily' "$plist" | tr -d ' ' | grep -E '^[0-9]+$' | sort | tr '\n' ' ')"
  [ "$got" = "1 2 " ] || { rm -rf "$tmp"; die "UIDeviceFamily is [$got], expected iPhone (1) and iPad (2)"; }
  got="$(/usr/libexec/PlistBuddy -c 'Print :ITSAppUsesNonExemptEncryption' "$plist" 2>/dev/null || echo missing)"
  [ "$got" = false ] || { rm -rf "$tmp"; die "ITSAppUsesNonExemptEncryption is $got, expected false (src-tauri/Info.ios.plist)"; }
  # the app's icon: compiled into Assets.car and named in Info.plist (App Store Connect refuses a build without it)
  [ -f "$app/Assets.car" ] || { rm -rf "$tmp"; die "no Assets.car in the app: the icon was not built in"; }
  got="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconName' "$plist" 2>/dev/null || echo missing)"
  [ "$got" = AppIcon ] || { rm -rf "$tmp"; die "CFBundleIcons names icon [$got], expected AppIcon"; }
  got="$(codesign -dvv "$app" 2>&1)"
  grep -q '^Authority=Apple Distribution' <<<"$got" || { rm -rf "$tmp"; die "the app is not signed for distribution: $(grep '^Authority' <<<"$got" | head -n1)"; }
  grep -q "^TeamIdentifier=$IOS_TEAM_ID\$" <<<"$got" || { rm -rf "$tmp"; die "the app is not signed by team $IOS_TEAM_ID"; }
  rm -rf "$tmp"
  say "✅ ipa checked: $want $short ($n), AppIcon, iPhone + iPad, export compliance answered, Apple Distribution of $IOS_TEAM_ID"
}

# Upload an ipa to App Store Connect. altool finds the key by its name in a directory: a copy of its
# own, removed right after. The verdict is read from the output, never the exit code alone.
ios_upload() {
  local keys out
  keys="$(mktemp -d)"
  chmod 700 "$keys"
  cp "$NOTARY_KEY_FILE" "$keys/AuthKey_$NOTARY_KEY_ID.p8"
  out="$(API_PRIVATE_KEYS_DIR="$keys" xcrun altool --upload-app --type ios --file "$1" --apiKey "$NOTARY_KEY_ID" --apiIssuer "$NOTARY_ISSUER" 2>&1)" || true
  rm -rf "$keys"
  printf '%s\n' "$out"
  grep -qiE 'UPLOAD SUCCEEDED|No errors uploading' <<<"$out" || die "upload of $(basename "$1") failed (see above)"
}

# The iPhone / iPad part of a round.
ios_round() {
  [ "$IOS" = true ] || { say "⏭ iPhone / iPad $IOS_OFF: skipped"; return 0; }
  step "iPhone / iPad"
  local job
  checkout origin/main
  job="$(asc plan)"
  if [ "$job" != null ]; then
    local tag sha short n
    tag="$(node -p 'JSON.parse(process.argv[1]).tag' "$job")"
    sha="$(node -p 'JSON.parse(process.argv[1]).sha' "$job")"
    short="$(node -p 'JSON.parse(process.argv[1]).short' "$job")"
    n="$(node -p 'JSON.parse(process.argv[1]).build' "$job")"
    say "== iOS: $tag on $sha as $short ($n)"
    ios_build "$sha" "$short" "$n"
    ios_upload "$IPA"
    say "✅ iOS: $short ($n) uploaded; App Store Connect processes it, a later round moves it on"
    checkout origin/main
  fi
  asc advance
}

# Take main's mac-release.sh and mac-status.mjs into the directory $2 from the bare clone $1 (see the
# header). They keep their names — the lock tells this script's processes by "mac-release.sh" on their
# command line (pid_lock), and a round finds mac-status.mjs next to itself. Every command checked by
# hand: this runs inside `if`, where set -e does not apply.
fetch_scripts() {
  local src="$1" bin="$2" f
  if [ ! -d "$src" ]; then git clone -q --bare "https://github.com/$REPO.git" "$src" || return 1; fi
  git -C "$src" fetch -q origin '+refs/heads/main:refs/heads/main' || return 1
  # the new copies keep their extension: node --check tells a module by it
  for f in mac-release.sh mac-status.mjs; do
    git -C "$src" show "main:client/scripts/$f" > "$bin/new-$f" || return 1
  done
  bash -n "$bin/new-mac-release.sh" || return 1
  node --check "$bin/new-mac-status.mjs" || return 1
  mv "$bin/new-mac-status.mjs" "$bin/mac-status.mjs" || return 1
  mv "$bin/new-mac-release.sh" "$bin/mac-release.sh" || return 1
  say "took main's mac-release.sh ($(git -C "$src" rev-parse --short main))"
}

# What launchd runs: main's script (fetched without touching the build checkout), then its round.
launch() {
  load_conf
  local lock="$WORK_DIR/launcher.lock" bin="$WORK_DIR/main" note="" log run
  log="$WORK_DIR/log/$(date +%F).log"
  mkdir -p "$bin"
  local got=0
  pid_lock "$lock" || got=$?
  if [ "$got" = 1 ]; then say "⏭ another launcher (pid ${LOCK_OWNER:-?}) is fetching" >>"$log"; return 0; fi
  if [ "$got" = 2 ]; then
    say "⏭ the launcher lock is not ours and its owner cannot be told (${LOCK_WHY}): left as it is" >>"$log"
    secret_ok "${GITHUB_TOKEN_FILE:-}" GITHUB_TOKEN_FILE >>"$log" 2>&1
    CAVIL_MAC_LAUNCH_NOTE="启动器锁的主人确认不了（${LOCK_WHY}），锁原样保留，这一轮不跑" status skipped >>"$log" 2>&1
    return 0
  fi
  if ! fetch_scripts "$WORK_DIR/launcher" "$bin" >>"$log" 2>&1; then
    rm -f "$bin/new-mac-release.sh" "$bin/new-mac-status.mjs"
    note="没取到主干上的脚本，用的是上次取到的那份"
    say "⚠️ main's mac-release.sh could not be taken: the last good copy runs" >>"$log"
  fi
  rm -f "$lock"
  run="$bin/mac-release.sh"
  if [ ! -f "$run" ]; then run="$0"; note="没取到主干上的脚本，用的是安装时的那份"; fi
  CAVIL_MAC_LAUNCH_NOTE="$note" exec bash "$run" round
}

install_agent() {
  load_conf
  local plist="$HOME/Library/LaunchAgents/$LABEL.plist" log="$WORK_DIR/log/launchd.log"
  mkdir -p "$HOME/Library/LaunchAgents"
  # the script runs from its own copy, so a checkout this script switches between commits never
  # changes the program that is running
  mkdir -p "$WORK_DIR/bin"
  cp "$here/mac-release.sh" "$WORK_DIR/bin/mac-release.sh"
  cp "$here/mac-status.mjs" "$WORK_DIR/bin/mac-status.mjs"
  sed -e "s|@LABEL@|$LABEL|g" -e "s|@SCRIPT@|$WORK_DIR/bin/mac-release.sh|g" -e "s|@CONF@|$CONF|g" \
      -e "s|@INTERVAL@|$INTERVAL|g" -e "s|@LOG@|$log|g" "$here/mac-release.plist.template" > "$plist"
  plutil -lint "$plist" >/dev/null
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
  say "installed $LABEL: every ${INTERVAL}s in the desktop session; log $log"
}

uninstall_agent() {
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
  say "removed $LABEL (settings, checkout and logs kept)"
}

cmd="${1:-}"
shift || true
case "$cmd" in
  round)
    load_conf
    log="$WORK_DIR/log/$(date +%F).log"
    # The round is a process of its own (round-now), so set -e applies in it: called as
    # `round … || …`, bash ignored it for the whole round, and a failed build went on to the next
    # step (GitHub#826). A process, not a subshell: its $$ is what the lock records (macOS's bash 3.2
    # has no $BASHPID).
    rc=0
    CAVIL_ROUND_LOG="$log" bash "$0" round-now "$@" >>"$log" 2>&1 || rc=$?
    [ "$rc" = 0 ] || say "❌ round failed (exit $rc), see $log" >>"$log"
    # logs older than 30 days go
    find "$WORK_DIR/log" -name '20*.log' -mtime +30 -delete 2>/dev/null || true
    exit "$rc"
    ;;
  round-now) ROUND_LOG="${CAVIL_ROUND_LOG:-/dev/null}"; round "$@" ;;
  launch) launch ;;
  build)
    [ -n "${1:-}" ] || die "usage: mac-release.sh build <commit> [<version>]"
    load_conf
    take_lock || die "a round or another build is going (${LOCK_WHY:-pid ${LOCK_OWNER:-?}}); try again when it is done"
    sha="$1"
    checkout "$sha"
    sha="$(git -C "$WORK_DIR/repo" rev-parse HEAD)"
    version="${2:-$(cd "$CLIENT" && node scripts/dev-version.mjs)}"
    keymode=throwaway
    [ -n "${UPDATE_KEY_FILE:-}" ] && keymode=real
    build_all "$sha" "$version" "$keymode"
    say "✅ built and checked $version ($sha), nothing published: $OUT"
    ;;
  ios-build)
    [ -n "${1:-}" ] || die "usage: mac-release.sh ios-build <commit> [<X.Y.Z> <n>]"
    load_conf
    [ "$IOS" = true ] || die "iPhone / iPad $IOS_OFF"
    take_lock || die "a round or another build is going (${LOCK_WHY:-pid ${LOCK_OWNER:-?}}); try again when it is done"
    checkout "$1"
    sha="$(git -C "$WORK_DIR/repo" rev-parse HEAD)"
    short="${2:-$(node -p "require('$CLIENT/package.json').version")}"
    n="${3:-$(git -C "$WORK_DIR/repo" rev-list --count "$sha")}"
    ios_build "$sha" "$short" "$n"
    say "✅ built and checked $IPA ($sha), nothing uploaded"
    ;;
  verify) load_conf; verify "$@" ;;
  install) install_agent ;;
  uninstall) uninstall_agent ;;
  status)
    load_conf
    launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E 'state|last exit' || echo "$LABEL not loaded"
    ls -t "$WORK_DIR/log/"20*.log 2>/dev/null | head -1 | xargs -I{} tail -20 {}
    ;;
  *) awk 'NR > 1 && /^set -euo pipefail/ { exit } NR > 1' "$0"; exit 2 ;;
esac
