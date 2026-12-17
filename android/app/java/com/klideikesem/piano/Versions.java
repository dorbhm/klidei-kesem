package com.klideikesem.piano;

/** Version strings such as "v1.2.0" or "1.10". Pure Java, so it is unit-tested on the JVM. */
final class Versions {
    private Versions() { }

    static String clean(String v) {
        v = v == null ? "" : v.trim();
        if (v.startsWith("v") || v.startsWith("V")) v = v.substring(1);
        return v;
    }

    /** negative when a is older than b, 0 when equal, positive when a is newer */
    static int compare(String a, String b) {
        String[] x = clean(a).split("[^0-9]+"), y = clean(b).split("[^0-9]+");
        int n = Math.max(x.length, y.length);
        for (int i = 0; i < n; i++) {
            long p = part(x, i), q = part(y, i);
            if (p != q) return p < q ? -1 : 1;
        }
        return 0;
    }

    private static long part(String[] s, int i) {
        if (i >= s.length || s[i].isEmpty() || s[i].length() > 9) return 0;
        return Long.parseLong(s[i]);
    }
}
