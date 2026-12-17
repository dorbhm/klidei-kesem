#!/usr/bin/env bash
#
# setup_tools.sh - provisions the self-contained Android build toolchain under ./tools
# (no Android SDK / Gradle / AGP needed; dl.google.com and Maven are not reachable here).
#
# Idempotent: every artifact is pinned by SHA-256 and re-downloaded only if missing or
# corrupt. Everything is installed below ./tools - nothing is installed system-wide.
#
#   ./setup_tools.sh            install whatever is missing
#   ./setup_tools.sh --force    wipe ./tools (except the download cache) and reinstall
#
# Needs: bash, curl, unzip, tar, dpkg-deb, sha256sum (all present on Ubuntu 24.04).
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLS="$ROOT/tools"
DL="$TOOLS/dl"

# ---------------------------------------------------------------------------------------
# Pinned artifacts
# ---------------------------------------------------------------------------------------

# Google bundletool (official release jar). It bundles Google's own builds of
#   * aapt2 (linux/aapt2)                 -> resource compiler/linker
#   * R8/D8 (com.android.tools.r8.D8)     -> dexer with Java 8+ desugaring
# The SHA-256 equals the one Homebrew (Formula/b/bundletool.rb) and nixpkgs publish for
# https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar
BUNDLETOOL_VERSION="1.18.3"
BUNDLETOOL_SHA256="a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29"
# GitHub release downloads are blocked in this sandbox; the npm package node-bundletool@1.0.0
# ships the byte-identical jar (verified by the SHA-256 above), so it is tried first.
BUNDLETOOL_NPM_TGZ="https://registry.npmjs.org/node-bundletool/-/node-bundletool-1.0.0.tgz"
BUNDLETOOL_GITHUB="https://github.com/google/bundletool/releases/download/${BUNDLETOOL_VERSION}/bundletool-all-${BUNDLETOOL_VERSION}.jar"

# android.jar (compile-time API stubs only - never packaged into the APK).
SABLE_COMMIT="1e98db1a199e8f7f85541af26bfc27019501b132"   # github.com/Sable/android-platforms
SABLE_BASE="https://raw.githubusercontent.com/Sable/android-platforms/${SABLE_COMMIT}"
declare -A ANDROID_JAR_SHA256=(
    [34]="6cea1df3efb77103ac3e2beb9bf4718964b0e0869ab16d39d29d5cbae1c147ad"
    [36]="d9eb9da824d9e247a352f570f01e1169e725b2954bca9e283a71786c59b59f9a"
)
PLATFORMS="${PLATFORMS:-34 36}"

# Optional newer aapt2 (Apktool's static build of AOSP aapt2). Only needed to link against
# android-35+ (Google's aapt2 2.19 from bundletool cannot read those android.jar files).
APKTOOL_COMMIT="b27469cf68eb53aded5086193a16a105a2347766"  # github.com/iBotPeaches/Apktool
APKTOOL_AAPT2_URL="https://raw.githubusercontent.com/iBotPeaches/Apktool/${APKTOOL_COMMIT}/brut.apktool/apktool-lib/src/main/resources/prebuilt/linux/aapt2"
APKTOOL_AAPT2_SHA256="6fbed5edaddcfbee99a3ae6e7208c8654c6cb2bedb4ed5cbbf4e154d7d38a745"

# Ubuntu 24.04 (noble) packages, extracted (not installed) under tools/ubuntu.
# SHA-256 values come from the signed apt package index.
UBUNTU_MIRROR="http://archive.ubuntu.com/ubuntu"   # plain http is fine: every file is hash-pinned
UBUNTU_DEBS=(
    # apksigner 31.0.2 (pure Java, contains the apksig library)
    "37a04ceb8c80b6956dd702b99d3a6b7cae1c0e8085d1334adc77b8f92a3117e6  pool/universe/a/android-platform-tools-apksig/apksigner_31.0.2-1ubuntu1_all.deb"
    # zipalign 10.0.0+r36 and the shared libraries it links against
    "e2110a1230da014fef69217b8bff5f9c41ef28445d8e4bece29c7ead6f8ed0b5  pool/universe/a/android-platform-build/zipalign_10.0.0+r36-1ubuntu2_amd64.deb"
    "2b91d308ce13d133b69076a3f1fb254dccb51b72dfc216b1865d40a5cf1b53b2  pool/universe/a/android-platform-tools/android-liblog_34.0.4-1build3_amd64.deb"
    "a15dc92c9373879a7391a9bb627376b98fb422fd41f0ddb6f3e4827b19229205  pool/universe/a/android-platform-tools/android-libutils_34.0.4-1build3_amd64.deb"
    "eb6657afd452ec67ea0a726a76734bd65fe1e5f36b5ca4b97df9ab651d06a45a  pool/universe/a/android-platform-tools/android-libziparchive_34.0.4-1build3_amd64.deb"
    "528842562fdf34b62fedbd6c49733cd583ec249820575ce913062232431155d8  pool/universe/a/android-platform-tools/android-libbase_34.0.4-1build3_amd64.deb"
    "7bbde3f2e38cc9542128f0b9eeb8bd0fa1aacb795ce151b671ba690d469f5fa2  pool/universe/a/android-platform-tools/android-libcutils_34.0.4-1build3_amd64.deb"
    "71ea510665c57491e3c333df57264c58757e88f2e07e084a78828e5843852675  pool/universe/a/android-platform-tools/android-libbacktrace_34.0.4-1build3_amd64.deb"
    "cca5a02eb4b7b489856a081320017de4bea44e64d74abd0d3c7037b851ead1c0  pool/universe/z/zopfli/libzopfli1_1.0.3-2_amd64.deb"
    # OpenJDK 17: javac/jlink/jmod + the JVM that runs D8 and apksigner.
    # (The system JDK 21 is deliberately NOT used: javac 21 emits MethodParameters
    #  attributes that crash D8 3.3.28, and JDK 17 is what that D8 generation was built for.)
    "bb03dddf74702148721701b82b601c6738b13251c56aeaf2b52edfbe2a551444  pool/main/o/openjdk-17/openjdk-17-jre-headless_17.0.11+9-1_amd64.deb"
    "349739da4fb8ac3810b54c70973aae3c6238d4cdb82e892db916d01e3d339c2d  pool/main/o/openjdk-17/openjdk-17-jdk-headless_17.0.11+9-1_amd64.deb"
)

# ---------------------------------------------------------------------------------------

log()  { printf '\033[1;34m[setup]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[setup] ERROR:\033[0m %s\n' "$*" >&2; exit 1; }
# Run a JVM tool, hiding the sandbox's "Picked up JAVA_TOOL_OPTIONS" banner.
jrun() { "$@" 2>&1 | { grep -v -E '^Picked up (_JAVA_OPTIONS|JAVA_TOOL_OPTIONS)' || true; }; }

sha_ok() { [ -f "$2" ] && echo "$1  $2" | sha256sum -c --status; }

# fetch <sha256> <dest> <url>...   (first URL that yields the pinned hash wins)
fetch() {
    local sha="$1" dest="$2" url; shift 2
    if sha_ok "$sha" "$dest"; then return 0; fi
    mkdir -p "$(dirname "$dest")"
    for url in "$@"; do
        log "download $url"
        if curl -fsSL --retry 2 --connect-timeout 30 -o "$dest.part" "$url" && sha_ok "$sha" "$dest.part"; then
            mv -f "$dest.part" "$dest"
            return 0
        fi
        rm -f "$dest.part"
        log "  ... failed or hash mismatch, trying next source"
    done
    die "could not obtain $(basename "$dest") with sha256 $sha"
}

if [ "${1:-}" = "--force" ]; then
    log "--force: removing installed tools (download cache is kept)"
    find "$TOOLS" -mindepth 1 -maxdepth 1 ! -name dl -exec rm -rf {} +
fi
mkdir -p "$DL" "$TOOLS/bin"

# ---------------------------------------------------------------------------------------
# 1. Ubuntu packages -> tools/ubuntu   (zipalign, apksigner, OpenJDK 17)
# ---------------------------------------------------------------------------------------
UB="$TOOLS/ubuntu"
JDK="$UB/usr/lib/jvm/java-17-openjdk-amd64"
if [ ! -f "$UB/.complete" ]; then
    rm -rf "$UB"; mkdir -p "$UB"
    for entry in "${UBUNTU_DEBS[@]}"; do
        sha="${entry%% *}"; path="${entry##* }"
        deb="$DL/debs/$(basename "$path")"
        fetch "$sha" "$deb" "$UBUNTU_MIRROR/$path"
        log "extract $(basename "$deb")"
        dpkg-deb -x "$deb" "$UB" 2>"$DL/extract.log" || { cat "$DL/extract.log" >&2; die "could not extract $deb"; }
    done
    # The JDK package points its config files at /etc/java-17-openjdk via absolute symlinks
    # (some sandboxes extract those as placeholder files holding the target path).
    # Replace both forms with real copies from the extracted tree so the JDK is relocatable.
    fixed=0
    while IFS= read -r -d '' f; do
        if [ -L "$f" ]; then target="$(readlink "$f")"; else target="$(head -c 300 "$f" | tr -d '\0')"; fi
        case "$target" in
            /etc/java-17-openjdk/*)
                if [ -f "$UB$target" ]; then rm -f "$f"; cp "$UB$target" "$f"; fixed=$((fixed + 1)); fi ;;
        esac
    done < <(find "$JDK" \( -type l -o \( -type f -size -300c \) \) -print0)
    log "relocated $fixed JDK config files"
    [ -s "$JDK/lib/jvm.cfg" ] && ! grep -q '^/etc/' "$JDK/lib/jvm.cfg" || cp "$JDK/lib/jvm.cfg-default" "$JDK/lib/jvm.cfg"
    touch "$UB/.complete"
fi
ln -sfn "ubuntu/usr/lib/jvm/java-17-openjdk-amd64" "$TOOLS/jdk17"
jrun "$JDK/bin/javac" -version >/dev/null || die "bundled JDK 17 does not run"

# ---------------------------------------------------------------------------------------
# 2. bundletool jar -> aapt2 + D8
# ---------------------------------------------------------------------------------------
BT="$TOOLS/bundletool/bundletool-all-${BUNDLETOOL_VERSION}.jar"
if ! sha_ok "$BUNDLETOOL_SHA256" "$BT"; then
    mkdir -p "$TOOLS/bundletool" "$DL/bundletool"
    tgz="$DL/bundletool/node-bundletool-1.0.0.tgz"
    got=0
    if [ ! -s "$tgz" ]; then
        log "download $BUNDLETOOL_NPM_TGZ"
        curl -fsSL --retry 2 --connect-timeout 30 -o "$tgz" "$BUNDLETOOL_NPM_TGZ" || rm -f "$tgz"
    fi
    if [ -s "$tgz" ]; then
        rm -rf "$DL/bundletool/x"; mkdir -p "$DL/bundletool/x"
        tar -xzf "$tgz" -C "$DL/bundletool/x" package/bundletool.jar 2>/dev/null || true
        if sha_ok "$BUNDLETOOL_SHA256" "$DL/bundletool/x/package/bundletool.jar"; then
            mv -f "$DL/bundletool/x/package/bundletool.jar" "$BT"; got=1
        fi
        rm -rf "$DL/bundletool/x"
        [ "$got" = 1 ] || rm -f "$tgz"          # cached tarball did not contain the pinned jar
    fi
    [ "$got" = 1 ] || fetch "$BUNDLETOOL_SHA256" "$BT" "$BUNDLETOOL_GITHUB"
fi
mkdir -p "$TOOLS/aapt2/google"
if [ ! -x "$TOOLS/aapt2/google/aapt2" ]; then
    unzip -o -q -j "$BT" linux/aapt2 -d "$TOOLS/aapt2/google"
    chmod +x "$TOOLS/aapt2/google/aapt2"
fi

# Optional newer aapt2 for android-35+
mkdir -p "$TOOLS/aapt2/apktool"
fetch "$APKTOOL_AAPT2_SHA256" "$DL/aapt2-apktool/aapt2" "$APKTOOL_AAPT2_URL"
if ! sha_ok "$APKTOOL_AAPT2_SHA256" "$TOOLS/aapt2/apktool/aapt2"; then
    cp "$DL/aapt2-apktool/aapt2" "$TOOLS/aapt2/apktool/aapt2"
fi
chmod +x "$TOOLS/aapt2/apktool/aapt2"

# ---------------------------------------------------------------------------------------
# 3. Platforms: android.jar + generated lambda stubs + javac system image
# ---------------------------------------------------------------------------------------
# javac >= 9 cannot take -bootclasspath together with -source 11/17, so (exactly like the
# Android Gradle Plugin does) android.jar is turned into a jlink "system image" that is
# passed to javac as --system. android.jar has no java.lang.invoke.LambdaMetafactory, so a
# tiny compile-time stub is added (the SDK ships the same thing as core-lambda-stubs.jar).
make_platform() {
    local api="$1" dir="$TOOLS/platforms/android-$1" jar work
    jar="$dir/android.jar"
    [ -n "${ANDROID_JAR_SHA256[$api]:-}" ] || die "no pinned android.jar for API $api"
    fetch "${ANDROID_JAR_SHA256[$api]}" "$DL/platforms/android-$api.jar" "$SABLE_BASE/android-$api/android.jar"
    if ! sha_ok "${ANDROID_JAR_SHA256[$api]}" "$jar"; then
        mkdir -p "$dir"; cp "$DL/platforms/android-$api.jar" "$jar"
        rm -rf "$dir/system-image" "$dir/core-lambda-stubs.jar"     # regenerate for the new jar
    fi
    if [ -f "$dir/system-image/lib/modules" ] && [ -f "$dir/system-image/lib/jrt-fs.jar" ] \
        && [ -f "$dir/core-lambda-stubs.jar" ]; then
        return 0
    fi
    log "android-$api: generating lambda stubs + javac system image"
    work="$(mktemp -d)"
    mkdir -p "$work/src/java/lang/invoke" "$work/stubs" "$work/classes" "$work/jmods"
    cat > "$work/src/java/lang/invoke/LambdaMetafactory.java" <<'EOF'
package java.lang.invoke;

/** Compile-time stub (never packaged): D8 desugars every lambda call site. */
public final class LambdaMetafactory {
    public static final int FLAG_SERIALIZABLE = 1;
    public static final int FLAG_MARKERS = 2;
    public static final int FLAG_BRIDGES = 4;

    private LambdaMetafactory() {}

    public static CallSite metafactory(MethodHandles.Lookup caller, String invokedName,
            MethodType invokedType, MethodType samMethodType, MethodHandle implMethod,
            MethodType instantiatedMethodType) throws LambdaConversionException {
        throw new RuntimeException("Stub!");
    }

    public static CallSite altMetafactory(MethodHandles.Lookup caller, String invokedName,
            MethodType invokedType, Object... args) throws LambdaConversionException {
        throw new RuntimeException("Stub!");
    }
}
EOF
    cat > "$work/src/java/lang/invoke/SerializedLambda.java" <<'EOF'
package java.lang.invoke;

/** Compile-time stub (never packaged). */
public final class SerializedLambda implements java.io.Serializable {
    private static final long serialVersionUID = 8025925345765570181L;

    public SerializedLambda(Class<?> capturingClass, String functionalInterfaceClass,
            String functionalInterfaceMethodName, String functionalInterfaceMethodSignature,
            int implMethodKind, String implClass, String implMethodName, String implMethodSignature,
            String instantiatedMethodType, Object[] capturedArgs) {
        throw new RuntimeException("Stub!");
    }

    public String getCapturingClass() { throw new RuntimeException("Stub!"); }
    public String getFunctionalInterfaceClass() { throw new RuntimeException("Stub!"); }
    public String getFunctionalInterfaceMethodName() { throw new RuntimeException("Stub!"); }
    public String getFunctionalInterfaceMethodSignature() { throw new RuntimeException("Stub!"); }
    public String getImplClass() { throw new RuntimeException("Stub!"); }
    public String getImplMethodName() { throw new RuntimeException("Stub!"); }
    public String getImplMethodSignature() { throw new RuntimeException("Stub!"); }
    public int getImplMethodKind() { throw new RuntimeException("Stub!"); }
    public final String getInstantiatedMethodType() { throw new RuntimeException("Stub!"); }
    public int getCapturedArgCount() { throw new RuntimeException("Stub!"); }
    public Object getCapturedArg(int i) { throw new RuntimeException("Stub!"); }
}
EOF
    jrun "$JDK/bin/javac" -source 8 -target 8 -Xlint:-options -bootclasspath "$jar" \
        -d "$work/stubs" "$work/src/java/lang/invoke/"*.java
    (cd "$work/stubs" && jrun "$JDK/bin/jar" cf "$dir/core-lambda-stubs.jar" .)

    # java.base := every class of android.jar + the stubs, all packages exported
    (cd "$work/classes" && unzip -q "$jar" '*.class' && cp -r "$work/stubs/." .)
    {
        echo "module java.base {"
        (cd "$work/classes" && find . -name '*.class' -printf '%h\n' | sort -u \
            | sed -e 's#^\./##' -e 's#/#.#g' -e 's#^#    exports #' -e 's#$#;#')
        echo "}"
    } > "$work/module-info.java"
    jrun "$JDK/bin/javac" --system none --patch-module "java.base=$work/classes" \
        -d "$work/classes" "$work/module-info.java"
    jrun "$JDK/bin/jmod" create --module-version 17 --target-platform linux-amd64 \
        --class-path "$work/classes" "$work/jmods/java.base.jmod"
    rm -rf "$dir/system-image"
    jrun "$JDK/bin/jlink" --module-path "$work/jmods" --add-modules java.base \
        --output "$dir/system-image" --disable-plugin system-modules
    cp "$JDK/lib/jrt-fs.jar" "$dir/system-image/lib/"
    rm -rf "$work"
    [ -f "$dir/system-image/lib/modules" ] || die "android-$api: system image was not created"
}
for api in $PLATFORMS; do make_platform "$api"; done

# ---------------------------------------------------------------------------------------
# 4. Wrapper commands in tools/bin (relocatable; usable by hand too)
# ---------------------------------------------------------------------------------------
wrapper() { # wrapper <name> <body...>
    local name="$1"; shift
    {
        echo '#!/usr/bin/env bash'
        echo '# generated by setup_tools.sh'
        echo 'TOOLS="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"'
        printf '%s\n' "$@"
    } > "$TOOLS/bin/$name"
    chmod +x "$TOOLS/bin/$name"
}
wrapper aapt2 \
    'exec "$TOOLS/aapt2/google/aapt2" "$@"'
wrapper aapt2-apktool \
    'exec "$TOOLS/aapt2/apktool/aapt2" "$@"'
wrapper d8 \
    "exec \"\$TOOLS/jdk17/bin/java\" -cp \"\$TOOLS/bundletool/bundletool-all-${BUNDLETOOL_VERSION}.jar\" com.android.tools.r8.D8 \"\$@\""
wrapper zipalign \
    'U="$TOOLS/ubuntu/usr/lib"' \
    'export LD_LIBRARY_PATH="$U/x86_64-linux-gnu/android:$U${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"' \
    'exec "$TOOLS/ubuntu/usr/lib/android-sdk/build-tools/debian/zipalign" "$@"'
wrapper apksigner \
    'exec "$TOOLS/jdk17/bin/java" -cp "$TOOLS/ubuntu/usr/share/java/apksigner.jar" com.android.apksigner.ApkSignerTool "$@"'
for t in java javac jar keytool; do
    wrapper "$t" "exec \"\$TOOLS/jdk17/bin/$t\" \"\$@\""
done

# ---------------------------------------------------------------------------------------
# 5. Smoke test + inventory
# ---------------------------------------------------------------------------------------
AAPT2_V="$("$TOOLS/bin/aapt2" version 2>&1 | head -1)"
AAPT2_ALT_V="$("$TOOLS/bin/aapt2-apktool" version 2>&1 | head -1)"
D8_V="$(jrun "$TOOLS/bin/d8" --version | head -1)"
JAVAC_V="$(jrun "$TOOLS/bin/javac" -version | head -1)"
APKSIGNER_V="$(jrun "$TOOLS/bin/apksigner" --version | head -1)"
ZIPALIGN_OUT="$("$TOOLS/bin/zipalign" 2>&1 || true)"     # prints usage and exits 2 without arguments
case "$ZIPALIGN_OUT" in *"Zip alignment utility"*) ;; *) die "zipalign does not run: $ZIPALIGN_OUT" ;; esac
[ -n "$D8_V" ] && [ -n "$APKSIGNER_V" ] || die "a Java tool does not run"

cat > "$TOOLS/SOURCES.txt" <<EOF
Android build toolchain inventory (generated by setup_tools.sh on $(date -u +%Y-%m-%dT%H:%M:%SZ))
==========================================================================================

aapt2      $AAPT2_V
           Google build, extracted from linux/aapt2 inside bundletool-all-${BUNDLETOOL_VERSION}.jar
D8 / R8    $D8_V
           Google build, class com.android.tools.r8.D8 inside bundletool-all-${BUNDLETOOL_VERSION}.jar
bundletool bundletool-all-${BUNDLETOOL_VERSION}.jar  sha256 ${BUNDLETOOL_SHA256}
           official: ${BUNDLETOOL_GITHUB}
           fetched from: ${BUNDLETOOL_NPM_TGZ} (package/bundletool.jar, byte-identical;
           the sha256 matches the one Homebrew and nixpkgs publish for the official jar)
aapt2 alt  $AAPT2_ALT_V   (only used when COMPILE_SDK >= 35)
           Apktool's static AOSP build: ${APKTOOL_AAPT2_URL}
           sha256 ${APKTOOL_AAPT2_SHA256}
zipalign   10.0.0+r36   Ubuntu noble package zipalign 1:10.0.0+r36-1ubuntu2 (+ android-lib* 1:34.0.4-1build3, libzopfli1)
apksigner  $APKSIGNER_V (apksig)   Ubuntu noble package apksigner 31.0.2-1ubuntu1
JDK        $JAVAC_V   Ubuntu noble packages openjdk-17-{jre,jdk}-headless 17.0.11+9-1
           (javac, jar, jlink, jmod, keytool; also the JVM that runs D8 and apksigner)
android.jar  API $(echo $PLATFORMS | sed 's/ /, API /g')
           github.com/Sable/android-platforms @ ${SABLE_COMMIT} (android-<api>/android.jar)
$(for api in $PLATFORMS; do echo "           android-$api sha256 ${ANDROID_JAR_SHA256[$api]}"; done)
           + generated per platform: core-lambda-stubs.jar, system-image/ (jlink image for javac --system)

Ubuntu packages (${UBUNTU_MIRROR}/<path>, sha256 from the signed apt index), extracted to tools/ubuntu:
$(printf '  %s\n' "${UBUNTU_DEBS[@]}")
EOF

log "toolchain ready:"
sed -n '4,20p' "$TOOLS/SOURCES.txt" | sed 's/^/    /'
