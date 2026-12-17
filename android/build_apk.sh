#!/usr/bin/env bash
#
# build_apk.sh - builds, signs and verifies the KlideiKesem APK without Gradle / Android SDK.
#
#   input   ./app/AndroidManifest.xml
#           ./app/java/**.java            (package com.klideikesem.piano)
#           ./app/res/**                  (Android resources)
#           $WEB_DIR/**                   (web app; packaged whole under assets/web/)
#   output  ../out/KlideiKesem.apk        (release-signed v1+v2+v3, zipaligned)
#
#   usage   ./build_apk.sh
#           WEB_DIR=/path/to/web ./build_apk.sh
#
# Pipeline: aapt2 compile -> aapt2 link (+assets, R.java) -> javac 17 (against android.jar)
#           -> D8 (dex, desugaring) -> zip classes.dex -> zipalign -> apksigner -> verification.
# Re-runnable: ./build is wiped on every run; the keystore is created once and then reused.
# The script stops with a non-zero exit code as soon as any step or check fails.
#
set -Eeuo pipefail

# ============================== configuration (edit here) ==============================
APP_ID="${APP_ID:-com.klideikesem.piano}"   # must equal package="" in AndroidManifest.xml
VERSION_CODE="${VERSION_CODE:-6}"
VERSION_NAME="${VERSION_NAME:-1.2.2}"
MIN_SDK="${MIN_SDK:-24}"
TARGET_SDK="${TARGET_SDK:-34}"
COMPILE_SDK="${COMPILE_SDK:-34}"            # 34 (Google aapt2) or 36 (uses the Apktool aapt2 build)
JAVA_LEVEL="${JAVA_LEVEL:-17}"              # javac -source/-target: 11 or 17 (D8 3.3 rejects sealed classes)
APK_NAME="${APK_NAME:-KlideiKesem}"

KEY_ALIAS="klideikesem"
KEY_DNAME="CN=Klidei Kesem, OU=Mobile, O=Klidei Kesem, L=Tel Aviv, C=IL"
KEY_VALIDITY_DAYS=10950                     # ~30 years
# =======================================================================================

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="${APP_DIR:-$ROOT/app}"
TOOLS="$ROOT/tools"
BUILD="${BUILD_DIR:-$ROOT/build}"
OUT_DIR="${OUT_DIR:-$(dirname "$ROOT")/out}"
WEB_DIR="${WEB_DIR:-$(dirname "$ROOT")/web}"
KEYSTORE_DIR="$ROOT/keystore"
KEYSTORE="$KEYSTORE_DIR/release.jks"
KEYSTORE_PASS_FILE="$KEYSTORE_DIR/password.txt"
OUT_APK="$OUT_DIR/$APK_NAME.apk"

step() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }
trap 'echo "command failed at line $LINENO: $BASH_COMMAND" >&2' ERR
trap 'rc=$?; [ $rc -eq 0 ] || printf "\n\033[1;31mBUILD FAILED\033[0m (exit code %s)\n" "$rc" >&2' EXIT
# Run a JVM tool, hiding the sandbox's "Picked up JAVA_TOOL_OPTIONS" banner (exit code is kept).
jrun() { "$@" 2>&1 | { grep -v -E '^Picked up (_JAVA_OPTIONS|JAVA_TOOL_OPTIONS)' || true; }; }

SECONDS=0

# --------------------------------------------------------------------------------------
step "0/8 toolchain + inputs"
# --------------------------------------------------------------------------------------
PLATFORM="$TOOLS/platforms/android-$COMPILE_SDK"
if [ ! -x "$TOOLS/bin/d8" ] || [ ! -f "$PLATFORM/system-image/lib/modules" ]; then
    echo "toolchain missing or incomplete -> running setup_tools.sh"
    "$ROOT/setup_tools.sh"
fi
ANDROID_JAR="$PLATFORM/android.jar"
SYSTEM_IMAGE="$PLATFORM/system-image"
if [ -z "${AAPT2:-}" ]; then
    # Google's aapt2 2.19 cannot parse android.jar of API 35+; Apktool's newer build can.
    if [ "$COMPILE_SDK" -ge 35 ]; then AAPT2="$TOOLS/bin/aapt2-apktool"; else AAPT2="$TOOLS/bin/aapt2"; fi
fi
D8="$TOOLS/bin/d8"; ZIPALIGN="$TOOLS/bin/zipalign"; APKSIGNER="$TOOLS/bin/apksigner"
JAVAC="$TOOLS/bin/javac"; JAR="$TOOLS/bin/jar"; KEYTOOL="$TOOLS/bin/keytool"
APKCHECK=(python3 -I "$ROOT/scripts/apkcheck.py")

[ -f "$ANDROID_JAR" ] && [ -f "$SYSTEM_IMAGE/lib/modules" ] || die "no platform for COMPILE_SDK=$COMPILE_SDK in $TOOLS/platforms"
[ -f "$APP/AndroidManifest.xml" ] || die "missing $APP/AndroidManifest.xml"
[ -d "$APP/res" ]  || die "missing $APP/res"
[ -d "$APP/java" ] || die "missing $APP/java"
[ -d "$WEB_DIR" ]  || die "WEB_DIR does not exist: $WEB_DIR"
WEB_DIR="$(cd "$WEB_DIR" && pwd)"
[ -f "$WEB_DIR/index.html" ] || die "WEB_DIR has no index.html: $WEB_DIR"
case "$JAVA_LEVEL" in 11|17) ;; *) die "JAVA_LEVEL must be 11 or 17 (got $JAVA_LEVEL)" ;; esac

echo "app id       : $APP_ID   version $VERSION_NAME ($VERSION_CODE)"
echo "sdk          : min $MIN_SDK, target $TARGET_SDK, compile $COMPILE_SDK   java level $JAVA_LEVEL"
echo "web assets   : $WEB_DIR"
echo "aapt2        : $("$AAPT2" version 2>&1 | head -1)"
echo "d8           : $(jrun "$D8" --version | head -1)"
echo "javac        : $(jrun "$JAVAC" -version | head -1)"

case "$BUILD" in ""|/|"$ROOT"|"$APP"|"$WEB_DIR"|"$TOOLS"|"$KEYSTORE_DIR"|"$HOME") die "refusing to wipe BUILD_DIR=$BUILD" ;; esac
rm -rf "$BUILD"
mkdir -p "$BUILD"/{gen,classes,dex,empty,assets/web} "$OUT_DIR"
rm -f "$OUT_APK" "$OUT_APK.idsig"       # never leave a stale APK behind a failed build

# --------------------------------------------------------------------------------------
step "1/8 aapt2 compile (resources)"
# --------------------------------------------------------------------------------------
"$AAPT2" compile --dir "$APP/res" -o "$BUILD/res.zip"
echo "compiled $(unzip -Z1 "$BUILD/res.zip" | wc -l) resource files"

# --------------------------------------------------------------------------------------
step "2/8 stage web assets -> assets/web"
# --------------------------------------------------------------------------------------
cp -RL "$WEB_DIR/." "$BUILD/assets/web/"
# aapt2 silently ignores every file/dir whose name starts with '.', so drop them explicitly
# (and say so) - the packaged tree is then verified byte-for-byte against this staging dir.
HIDDEN="$(cd "$BUILD/assets/web" && find . -mindepth 1 -name '.*' -prune -print)"
if [ -n "$HIDDEN" ]; then
    echo "NOTE: hidden entries are not packaged:"; echo "$HIDDEN" | sed 's/^/    /'
    (cd "$BUILD/assets/web" && find . -mindepth 1 -name '.*' -prune -exec rm -rf {} +)
fi
find "$BUILD/assets/web" -type d -empty -delete
WEB_COUNT="$(find "$BUILD/assets/web" -type f | wc -l)"
echo "staged $WEB_COUNT files ($(du -sh "$BUILD/assets/web" | cut -f1))"

# --------------------------------------------------------------------------------------
step "3/8 aapt2 link (manifest + resources + assets -> base APK, R.java)"
# --------------------------------------------------------------------------------------
"$AAPT2" link \
    -o "$BUILD/base.apk" \
    -I "$ANDROID_JAR" \
    --manifest "$APP/AndroidManifest.xml" \
    --java "$BUILD/gen" \
    -A "$BUILD/assets" \
    --min-sdk-version "$MIN_SDK" \
    --target-sdk-version "$TARGET_SDK" \
    --version-code "$VERSION_CODE" \
    --version-name "$VERSION_NAME" \
    "$BUILD/res.zip"
echo "linked $(basename "$BUILD/base.apk") ($(stat -c %s "$BUILD/base.apk") bytes)"

# --------------------------------------------------------------------------------------
step "4/8 javac (Java $JAVA_LEVEL, against android-$COMPILE_SDK)"
# --------------------------------------------------------------------------------------
find "$APP/java" "$BUILD/gen" -name '*.java' | sort > "$BUILD/sources.txt"
[ -s "$BUILD/sources.txt" ] || die "no .java sources found"
# --system = android.jar as a jlink image (the AGP way); string concat is compiled inline
# because Android has no java.lang.invoke.StringConcatFactory. The class path is an empty
# directory so that nothing from the current directory can leak into the compilation.
# shellcheck disable=SC2086
jrun "$JAVAC" \
    --system "$SYSTEM_IMAGE" \
    -source "$JAVA_LEVEL" -target "$JAVA_LEVEL" \
    -XDstringConcat=inline \
    -classpath "$BUILD/empty" \
    -encoding UTF-8 -proc:none ${JAVAC_FLAGS:-} \
    -d "$BUILD/classes" \
    @"$BUILD/sources.txt"
(cd "$BUILD/classes" && jrun "$JAR" cf "$BUILD/classes.jar" .)
echo "compiled $(wc -l < "$BUILD/sources.txt") source files -> $(find "$BUILD/classes" -name '*.class' | wc -l) classes"

# --------------------------------------------------------------------------------------
step "5/8 D8 (dex, min-api $MIN_SDK, release)"
# --------------------------------------------------------------------------------------
jrun "$D8" --release --min-api "$MIN_SDK" --lib "$ANDROID_JAR" --output "$BUILD/dex" "$BUILD/classes.jar"
ls "$BUILD/dex"/classes*.dex >/dev/null 2>&1 || die "D8 produced no classes.dex"
cp "$BUILD/base.apk" "$BUILD/unaligned.apk"
(cd "$BUILD/dex" && zip -q -X -9 "$BUILD/unaligned.apk" classes*.dex)
(cd "$BUILD/dex" && ls -l classes*.dex | awk '{print $NF": "$5" bytes"}')

# --------------------------------------------------------------------------------------
step "6/8 zipalign (4-byte)"
# --------------------------------------------------------------------------------------
"$ZIPALIGN" -f -p 4 "$BUILD/unaligned.apk" "$BUILD/aligned.apk"
echo "aligned"

# --------------------------------------------------------------------------------------
step "7/8 sign (apksigner, schemes v1 + v2 + v3)"
# --------------------------------------------------------------------------------------
if [ ! -f "$KEYSTORE" ]; then
    echo "no keystore yet -> generating $KEYSTORE (RSA 2048, $KEY_VALIDITY_DAYS days)"
    mkdir -p "$KEYSTORE_DIR"
    [ ! -e "$KEYSTORE_PASS_FILE" ] || die "$KEYSTORE_PASS_FILE exists but $KEYSTORE does not - refusing to guess"
    (umask 077; head -c 18 /dev/urandom | base64 | tr -d '/+=\n' > "$KEYSTORE_PASS_FILE"; echo >> "$KEYSTORE_PASS_FILE")
    KS_PASS="$(head -n 1 "$KEYSTORE_PASS_FILE")"
    jrun "$KEYTOOL" -genkeypair -noprompt \
        -keystore "$KEYSTORE" -storetype PKCS12 \
        -alias "$KEY_ALIAS" -keyalg RSA -keysize 2048 -sigalg SHA256withRSA \
        -validity "$KEY_VALIDITY_DAYS" -dname "$KEY_DNAME" \
        -storepass:file "$KEYSTORE_PASS_FILE" -keypass:file "$KEYSTORE_PASS_FILE"
    chmod 600 "$KEYSTORE"
    (umask 077; : > "$KEYSTORE_DIR/README.txt")
    cat > "$KEYSTORE_DIR/README.txt" <<EOF
KlideiKesem (com.klideikesem.piano) - RELEASE SIGNING KEY
==========================================================
Generated by build_apk.sh on $(date -u +%Y-%m-%dT%H:%M:%SZ). build_apk.sh reuses this keystore and never
regenerates it while release.jks exists.

  keystore file   : release.jks   (PKCS12 container)
  key alias       : $KEY_ALIAS
  store password  : $KS_PASS
  key password    : $KS_PASS      (PKCS12: identical to the store password)
  key             : RSA 2048, SHA256withRSA, valid $KEY_VALIDITY_DAYS days (~30 years)
  subject DN      : $KEY_DNAME
  password.txt    : the same password on a single line (read by build_apk.sh / apksigner)

KEEP release.jks AND THE PASSWORD SAFE AND BACKED UP. Android only installs an update over
an existing installation when it is signed with the same key; if this keystore is lost, users
must uninstall the app (losing its data) before a build signed with a new key can be installed.
Do not publish this directory.

Inspect:  keytool -list -v -keystore release.jks -storepass:file password.txt
EOF
else
    echo "reusing keystore $KEYSTORE"
fi
[ -s "$KEYSTORE_PASS_FILE" ] || die "missing $KEYSTORE_PASS_FILE (keystore password, single line)"
# (no --key-pass: apksigner falls back to the keystore password, which PKCS12 shares with the key)
jrun "$APKSIGNER" sign \
    --ks "$KEYSTORE" --ks-key-alias "$KEY_ALIAS" \
    --ks-pass "file:$KEYSTORE_PASS_FILE" \
    --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
    --v4-signing-enabled false \
    --out "$BUILD/$APK_NAME.apk" "$BUILD/aligned.apk"
APK="$BUILD/$APK_NAME.apk"
echo "signed $(basename "$APK")"

# --------------------------------------------------------------------------------------
step "8/8 verification"
# --------------------------------------------------------------------------------------
echo "--- apksigner verify --verbose --print-certs"
jrun "$APKSIGNER" verify --verbose --print-certs "$APK" | tee "$BUILD/verify.txt"
grep -q '^Verifies' "$BUILD/verify.txt" || die "apksigner verify failed"
echo
# With minSdk >= 24 the default run never consults the JAR (v1) signature and reports it as
# "false" (= not used). Verifying as if for API 21+ exercises all three schemes.
echo "--- apksigner verify --verbose --min-sdk-version 21   (forces the v1/JAR signature to be checked too)"
jrun "$APKSIGNER" verify --verbose --min-sdk-version 21 "$APK" \
    | { grep -E '^(Verifies|Verified using v[1-3] )' || true; } | tee "$BUILD/verify-all-schemes.txt"
for v in 1 2 3; do
    grep -q -E "^Verified using v$v scheme .*: true" "$BUILD/verify-all-schemes.txt" || die "APK signature scheme v$v did not verify"
done

echo
echo "--- zipalign -c 4"
"$ZIPALIGN" -c 4 "$APK" && echo "alignment OK (4-byte)"

echo
echo "--- aapt2 dump badging"
"$AAPT2" dump badging "$APK" > "$BUILD/badging.txt"
grep -E "^ *(package:|sdkVersion:|minSdkVersion:|targetSdkVersion:|uses-permission|uses-feature|uses-implied-feature|application-label|application:|launchable-activity:|supports-screens:|locales:|densities:)" "$BUILD/badging.txt"
badge() { grep -q -F -- "$1" "$BUILD/badging.txt" || die "badging check failed, expected: $1"; }
badge "package: name='$APP_ID' versionCode='$VERSION_CODE' versionName='$VERSION_NAME'"
# aapt2 <= 2.19 prints "sdkVersion:", newer builds print "minSdkVersion:"
grep -q -E "^(sdkVersion|minSdkVersion):'$MIN_SDK'\$" "$BUILD/badging.txt" || die "badging check failed, expected minSdkVersion $MIN_SDK"
badge "targetSdkVersion:'$TARGET_SDK'"
grep -q "^launchable-activity: name='" "$BUILD/badging.txt" || die "no launchable (MAIN/LAUNCHER) activity"
grep -q "^application-label:'..*'" "$BUILD/badging.txt" || die "empty application label"

echo
echo "--- APK contents (unzip -l)"
unzip -l "$APK"

echo
echo "--- static sanity checks (manifest <-> dex <-> zip <-> web assets)"
"$AAPT2" dump xmltree --file AndroidManifest.xml "$APK" > "$BUILD/manifest.xmltree.txt"
"${APKCHECK[@]}" check \
    --apk "$APK" --xmltree "$BUILD/manifest.xmltree.txt" \
    --app-id "$APP_ID" --min-sdk "$MIN_SDK" --target-sdk "$TARGET_SDK" \
    --web-staging "$BUILD/assets/web"

echo
echo "--- required entries"
MAIN_CLASS="$(sed -n "s/^launchable-activity: name='\([^']*\)'.*/\1/p" "$BUILD/badging.txt" | head -n 1)"
MAIN_DESC="L$(echo "$MAIN_CLASS" | tr . /);"
"${APKCHECK[@]}" classes "$APK" > "$BUILD/dex-classes.txt"
grep -F -- "$MAIN_DESC " "$BUILD/dex-classes.txt" || die "classes.dex does not define $MAIN_DESC"
echo "OK  classes.dex defines $MAIN_DESC ($(wc -l < "$BUILD/dex-classes.txt") classes in total)"
unzip -l "$APK" assets/web/index.html | grep -F 'assets/web/index.html' || die "assets/web/index.html is not in the APK"
echo "OK  assets/web/index.html is packaged"

# Publish only after every check passed.
cp "$APK" "$OUT_APK"
printf '\n\033[1;32mBUILD SUCCESSFUL\033[0m in %ss\n' "$SECONDS"
echo "  $OUT_APK"
echo "  size   : $(stat -c %s "$OUT_APK") bytes"
echo "  sha256 : $(sha256sum "$OUT_APK" | cut -d' ' -f1)"
