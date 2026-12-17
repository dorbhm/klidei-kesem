#!/usr/bin/env python3
"""Static APK sanity checks used by build_apk.sh (standard library only).

  apkcheck.py classes <apk-or-dex>      one "Lpkg/Name; extends Lsuper;" line per class defined in classes*.dex
  apkcheck.py check --apk A --xmltree T --app-id ID --min-sdk N --target-sdk N --web-staging DIR
        T   = output of `aapt2 dump xmltree --file AndroidManifest.xml A`
        DIR = directory whose tree must be packaged byte-identically under assets/web/

`check` exits non-zero (after printing every FAIL line) if anything is wrong. It catches the
mistakes that otherwise only show up as an install failure or a crash at launch:
  * a manifest component (activity/service/receiver/provider/application) whose class is not in the dex
  * a component with an <intent-filter> but no android:exported (install is refused on Android 12+)
  * undesugared references (LambdaMetafactory, StringConcatFactory, java.lang.Record on minSdk < 34)
  * resources.arsc compressed/unaligned (install is refused when targetSdk >= 30), unaligned stored entries
  * missing signature block / v1 signature files, duplicate zip entries
  * web assets missing from, or different in, the APK (CRC-32 of every file is compared)
"""
import argparse
import os
import re
import struct
import sys
import zipfile
import zlib

ANDROID_NS = "http://schemas.android.com/apk/res/android"


# ----------------------------------------------------------------------------- dex
def _uleb(buf, off):
    result = shift = 0
    while True:
        b = buf[off]
        off += 1
        result |= (b & 0x7F) << shift
        if not b & 0x80:
            return result, off
        shift += 7


class Dex:
    def __init__(self, name, data):
        self.name, self.d = name, data
        if data[:4] != b"dex\n":
            raise ValueError(f"{name}: not a dex file")
        self.version = data[4:7].decode()
        (self.file_size,) = struct.unpack_from("<I", data, 0x20)
        if self.file_size != len(data):
            raise ValueError(f"{name}: header file_size {self.file_size} != actual size {len(data)}")
        (self.string_ids_size, self.string_ids_off, self.type_ids_size, self.type_ids_off,
         _ps, _po, self.field_ids_size, _fo, self.method_ids_size, _mo,
         self.class_defs_size, self.class_defs_off) = struct.unpack_from("<12I", data, 0x38)

    def string(self, idx):
        (off,) = struct.unpack_from("<I", self.d, self.string_ids_off + 4 * idx)
        _, off = _uleb(self.d, off)                           # utf16 length, then MUTF-8 bytes
        end = self.d.index(b"\0", off)
        return self.d[off:end].decode("utf-8", "replace")

    def type(self, idx):
        if idx == 0xFFFFFFFF:
            return None
        (sidx,) = struct.unpack_from("<I", self.d, self.type_ids_off + 4 * idx)
        return self.string(sidx)

    def types(self):
        return [self.type(i) for i in range(self.type_ids_size)]

    def classes(self):
        out = []
        for i in range(self.class_defs_size):
            cls, _flags, sup = struct.unpack_from("<3I", self.d, self.class_defs_off + 32 * i)
            out.append((self.type(cls), self.type(sup)))
        return out


def load_dexes(path):
    with open(path, "rb") as f:
        if f.read(4) == b"dex\n":
            f.seek(0)
            return [Dex(os.path.basename(path), f.read())]
    with zipfile.ZipFile(path) as z:
        names = sorted(n for n in z.namelist() if re.fullmatch(r"classes\d*\.dex", n))
        return [Dex(n, z.read(n)) for n in names]


# ----------------------------------------------------------------------------- manifest (aapt2 xmltree)
class Element:
    def __init__(self, tag, parent):
        self.tag, self.parent, self.attrs, self.children = tag, parent, {}, []

    def get(self, name, ns=ANDROID_NS):
        return self.attrs.get((ns, name))

    def iter(self, tag=None):
        if tag is None or self.tag == tag:
            yield self
        for c in self.children:
            yield from c.iter(tag)


_E = re.compile(r"^(\s*)E: (\S+)")
_A = re.compile(r"^\s*A: (?:(\S+):)?([A-Za-z_][\w.]*)(?:\(0x[0-9a-fA-F]+\))?=(.*)$")
_RAW = re.compile(r'\(Raw: "(.*)"\)\s*$')


def parse_xmltree(path):
    root, stack = None, []          # stack of (indent, element)
    with open(path, encoding="utf-8") as f:
        for line in f:
            m = _E.match(line)
            if m:
                indent = len(m.group(1))
                while stack and stack[-1][0] >= indent:
                    stack.pop()
                el = Element(m.group(2), stack[-1][1] if stack else None)
                if stack:
                    stack[-1][1].children.append(el)
                else:
                    root = el
                stack.append((indent, el))
                continue
            m = _A.match(line)
            if m and stack:
                ns, name, value = m.group(1) or "", m.group(2), m.group(3).strip()
                raw = _RAW.search(value)
                if raw:
                    value = raw.group(1)
                elif value.startswith('"') and value.endswith('"'):
                    value = value[1:-1]
                stack[-1][1].attrs[(ns, name)] = value
    if root is None or root.tag != "manifest":
        raise ValueError(f"{path}: no <manifest> element found")
    return root


def class_descriptor(package, name):
    if name.startswith("."):
        name = package + name
    elif "." not in name:
        name = package + "." + name
    return "L" + name.replace(".", "/") + ";"


# ----------------------------------------------------------------------------- zip helpers
def data_offset(fp, info):
    """Offset of an entry's data (local header is 30 bytes + name + extra)."""
    fp.seek(info.header_offset)
    hdr = fp.read(30)
    if hdr[:4] != b"PK\x03\x04":
        raise ValueError(f"{info.filename}: bad local file header")
    name_len, extra_len = struct.unpack_from("<HH", hdr, 26)
    return info.header_offset + 30 + name_len + extra_len


def entry_name(info):
    """Entry name as Android reads it: always UTF-8 (aapt2 does not set the zip UTF-8 flag,
    so Python decodes non-ASCII names as cp437)."""
    if info.flag_bits & 0x800:
        return info.filename
    try:
        return info.filename.encode("cp437").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return info.filename


def has_apk_signing_block(path):
    with open(path, "rb") as f:
        data = f.read()
    eocd = data.rfind(b"PK\x05\x06")
    if eocd < 0:
        return False
    (cd_offset,) = struct.unpack_from("<I", data, eocd + 16)
    return data[cd_offset - 16:cd_offset] == b"APK Sig Block 42"


def file_crc(path):
    crc = 0
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            crc = zlib.crc32(chunk, crc)
    return crc & 0xFFFFFFFF


# ----------------------------------------------------------------------------- check
def check(args):
    fails, lines = [], []

    def ok(msg):
        lines.append(f"OK    {msg}")

    def fail(msg):
        lines.append(f"FAIL  {msg}")
        fails.append(msg)

    # ---- manifest
    manifest = parse_xmltree(args.xmltree)
    package = manifest.get("package", ns="")
    if package == args.app_id:
        ok(f"manifest package = {package}")
    else:
        fail(f"manifest package is {package!r}, expected {args.app_id!r}")
    uses_sdk = next(manifest.iter("uses-sdk"), None)
    min_sdk = uses_sdk.get("minSdkVersion") if uses_sdk else None
    target_sdk = uses_sdk.get("targetSdkVersion") if uses_sdk else None
    if (min_sdk, target_sdk) == (str(args.min_sdk), str(args.target_sdk)):
        ok(f"uses-sdk min={min_sdk} target={target_sdk}")
    else:
        fail(f"uses-sdk is min={min_sdk} target={target_sdk}, expected min={args.min_sdk} target={args.target_sdk}")
    app = next(manifest.iter("application"), None)
    if app is None:
        fail("manifest has no <application>")
    elif app.get("debuggable") == "true":
        lines.append("WARN  android:debuggable=true (not a release configuration)")

    # ---- dex
    dexes = load_dexes(args.apk)
    if not dexes:
        fail("APK contains no classes.dex")
    defined, referenced = {}, set()
    for dex in dexes:
        for cls, sup in dex.classes():
            defined[cls] = sup
        referenced.update(dex.types())
        ok(f"{dex.name}: dex {dex.version}, {dex.class_defs_size} classes, "
           f"{dex.method_ids_size} method refs, {dex.file_size} bytes")

    # ---- manifest components must exist in the dex; exported must be explicit
    components = []
    if app is not None:
        for attr in ("name", "backupAgent", "appComponentFactory"):
            if app.get(attr):
                components.append((f"application android:{attr}", app.get(attr), None))
        for tag in ("activity", "service", "receiver", "provider"):
            for el in app.iter(tag):
                components.append((tag, el.get("name"), el))
        for el in app.iter("activity-alias"):
            components.append(("activity-alias target", el.get("targetActivity"), None))
            if any(c.tag == "intent-filter" for c in el.children) and el.get("exported") is None:
                fail(f"<activity-alias {el.get('name')}> has an intent-filter but no android:exported")
    launchers = 0
    for kind, name, el in components:
        if not name:
            fail(f"<{kind}> without android:name")
            continue
        desc = class_descriptor(package or "", name)
        if desc in defined:
            ok(f"{kind} {name} -> {desc} is defined in the dex (extends {defined[desc]})")
        else:
            fail(f"{kind} {name} -> {desc} is NOT defined in classes*.dex")
        if el is None:
            continue
        filters = [c for c in el.children if c.tag == "intent-filter"]
        if filters and el.get("exported") is None and args.target_sdk >= 31:
            fail(f"<{kind} {name}> has an intent-filter but no android:exported (required when targetSdk >= 31)")
        for flt in filters:
            actions = {c.get("name") for c in flt.children if c.tag == "action"}
            cats = {c.get("name") for c in flt.children if c.tag == "category"}
            if "android.intent.action.MAIN" in actions and "android.intent.category.LAUNCHER" in cats:
                launchers += 1
                if el.get("exported") != "true":
                    fail(f"launcher activity {name} must have android:exported=\"true\"")
    if launchers == 1:
        ok("exactly one MAIN/LAUNCHER activity, exported")
    elif launchers == 0:
        fail("no MAIN/LAUNCHER activity")
    else:
        lines.append(f"WARN  {launchers} MAIN/LAUNCHER activities (several launcher icons)")

    # ---- desugaring completeness
    undesugared = ["Ljava/lang/invoke/LambdaMetafactory;", "Ljava/lang/invoke/StringConcatFactory;"]
    if args.min_sdk < 34:
        undesugared += ["Ljava/lang/Record;", "Ljava/lang/runtime/ObjectMethods;"]
    left = sorted(t for t in undesugared if t in referenced)
    if left:
        fail(f"dex still references {', '.join(left)} (not available on API {args.min_sdk} devices)")
    else:
        ok("no undesugared lambda / string-concat / record references in the dex")

    # ---- zip container
    with zipfile.ZipFile(args.apk) as z, open(args.apk, "rb") as fp:
        infos = z.infolist()
        names = [i.filename for i in infos]
        dups = sorted({n for n in names if names.count(n) > 1})
        if dups:
            fail(f"duplicate zip entries: {dups}")
        byname = {i.filename: i for i in infos}
        for required in ("AndroidManifest.xml", "resources.arsc", "classes.dex"):
            if required not in byname:
                fail(f"{required} missing from the APK")
        arsc = byname.get("resources.arsc")
        if arsc is not None:
            if arsc.compress_type != zipfile.ZIP_STORED:
                fail("resources.arsc is compressed (must be stored when targetSdk >= 30)")
            elif data_offset(fp, arsc) % 4:
                fail("resources.arsc is not 4-byte aligned")
            else:
                ok("resources.arsc is stored uncompressed and 4-byte aligned")
        unaligned = [i.filename for i in infos
                     if i.compress_type == zipfile.ZIP_STORED and i.file_size and data_offset(fp, i) % 4]
        if unaligned:
            fail(f"stored entries not 4-byte aligned: {unaligned[:10]}")
        else:
            stored = sum(1 for i in infos if i.compress_type == zipfile.ZIP_STORED)
            ok(f"all {stored} stored entries are 4-byte aligned ({len(infos)} entries in total)")
        native = [n for n in names if n.startswith("lib/") and n.endswith(".so")]
        if native:
            lines.append(f"WARN  {len(native)} native libraries present (check ABI coverage and 16 KB page alignment)")
        v1 = [n for n in names if re.fullmatch(r"META-INF/[^/]+\.(SF|RSA|DSA|EC)", n)]
        if "META-INF/MANIFEST.MF" in byname and len(v1) >= 2:
            ok(f"v1 (JAR) signature files present: {', '.join(sorted(v1))}")
        else:
            fail("v1 (JAR) signature files are missing")
        bad = z.testzip()
        if bad:
            fail(f"zip CRC error in {bad}")
        else:
            ok("zip CRCs of all entries verify")

        # ---- web assets: staging tree == assets/web/ (names and CRC-32)
        prefix = "assets/web/"
        packaged = {entry_name(i)[len(prefix):]: i for i in infos if i.filename.startswith(prefix)}
        staged = {}
        for base, _dirs, files in os.walk(args.web_staging):
            for fn in files:
                full = os.path.join(base, fn)
                staged[os.path.relpath(full, args.web_staging).replace(os.sep, "/")] = full
        missing = sorted(set(staged) - set(packaged))
        extra = sorted(set(packaged) - set(staged))
        differ = sorted(n for n in set(staged) & set(packaged) if file_crc(staged[n]) != packaged[n].CRC)
        if missing:
            fail(f"{len(missing)} web files are missing from the APK: {missing[:10]}")
        if extra:
            fail(f"{len(extra)} unexpected files under assets/web/: {extra[:10]}")
        if differ:
            fail(f"{len(differ)} web files differ from the source: {differ[:10]}")
        if "index.html" not in packaged:
            fail("assets/web/index.html is missing")
        if not (missing or extra or differ):
            size = sum(i.file_size for i in packaged.values())
            ok(f"assets/web/ holds all {len(packaged)} web files, byte-identical to the source ({size} bytes)")
        non_ascii = sorted(n for n in packaged if not n.isascii())
        if non_ascii:
            lines.append(f"WARN  {len(non_ascii)} asset names are not ASCII (works, but ASCII names are safer): {non_ascii[:5]}")

    if has_apk_signing_block(args.apk):
        ok("APK Signing Block present (v2/v3 signatures)")
    else:
        fail("no APK Signing Block (v2/v3 signature missing)")

    print("\n".join(lines))
    if fails:
        print(f"\n{len(fails)} sanity check(s) FAILED", file=sys.stderr)
        return 1
    print(f"all sanity checks passed ({sum(1 for line in lines if line.startswith('OK'))} checks)")
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("classes")
    c.add_argument("path")
    k = sub.add_parser("check")
    k.add_argument("--apk", required=True)
    k.add_argument("--xmltree", required=True)
    k.add_argument("--app-id", required=True)
    k.add_argument("--min-sdk", type=int, required=True)
    k.add_argument("--target-sdk", type=int, required=True)
    k.add_argument("--web-staging", required=True)
    args = ap.parse_args()
    if args.cmd == "classes":
        dexes = load_dexes(args.path)
        if not dexes:
            sys.exit(f"{args.path}: no classes*.dex found")
        for dex in dexes:
            for cls, sup in dex.classes():
                print(f"{cls} extends {sup}")
        return 0
    return check(args)


if __name__ == "__main__":
    sys.exit(main())
