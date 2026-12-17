package com.klideikesem.piano;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/**
 * In-app updates from the project's public GitHub repository: dist/latest.json + the APK next to it,
 * or, when that file is absent, the latest GitHub release.
 *
 * check()    asks GitHub for the latest release and compares its tag with the installed version.
 * download() fetches the release's .apk and hands it to the system installer, which asks the user to confirm.
 *
 * Trust: the download is HTTPS from this repository only, and Android itself refuses any APK that is not signed
 * with the same key as the installed app. The signing key is never part of the repository.
 */
final class Updater {
    static final String ACTION_STATUS = "com.klideikesem.piano.INSTALL_STATUS";
    private static final long MAX_APK = 150L * 1024 * 1024;

    interface Sink { void send(String json); }

    private final Activity act;
    private final String repo;
    private final Sink sink;
    private volatile String apkUrl;
    private volatile long apkSize;
    private volatile boolean busy;

    Updater(Activity act, String repo, Sink sink) {
        this.act = act; this.repo = repo == null ? "" : repo.trim(); this.sink = sink;
    }

    boolean configured() { return repo.matches("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+"); }

    String versionName() {
        try { return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionName; }
        catch (PackageManager.NameNotFoundException e) { return "0"; }
    }

    @SuppressWarnings("deprecation")
    private static long code(PackageInfo pi) { return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode; }

    long versionCode() {
        try { return code(act.getPackageManager().getPackageInfo(act.getPackageName(), 0)); }
        catch (PackageManager.NameNotFoundException e) { return 0; }
    }

    String info() {
        try {
            return new JSONObject().put("version", versionName()).put("code", versionCode()).put("repo", repo).put("updates", configured()).toString();
        } catch (JSONException e) { return "{}"; }
    }

    private void emit(JSONObject o) { sink.send(o.toString()); }

    private void error(String code, String detail) {
        try { emit(new JSONObject().put("stage", "error").put("code", code).put("detail", detail == null ? "" : detail)); }
        catch (JSONException ignored) { }
    }

    private HttpURLConnection open(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(12000); c.setReadTimeout(20000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "KlideiKesem/" + versionName());
        return c;
    }

    void check() {
        if (busy) return;
        if (!configured()) { error("norepo", ""); return; }
        busy = true;
        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                // 1) the repository's own dist/latest.json (published by a plain push)
                String base = "https://raw.githubusercontent.com/" + repo + "/main/dist/";
                c = open(base + "latest.json?t=" + (System.currentTimeMillis() / 60000));
                int mh = c.getResponseCode();
                if (mh == 200) {
                    JSONObject m = new JSONObject(read(c.getInputStream(), 200_000));
                    String ver = m.optString("version", ""), file = m.optString("apk", ""), mnotes = m.optString("notes", "");
                    if (mnotes.length() > 500) mnotes = mnotes.substring(0, 500) + "…";
                    long msize = m.optLong("size", 0);
                    String cur = versionName();
                    boolean mnewer = Versions.compare(ver, cur) > 0 && m.optLong("code", Long.MAX_VALUE) > versionCode();
                    if (mnewer && !file.matches("[A-Za-z0-9_.-]+\\.apk")) { error("noapk", Versions.clean(ver)); return; }
                    apkUrl = mnewer ? base + file : null; apkSize = msize;
                    emit(new JSONObject().put("stage", "checked").put("newer", mnewer).put("latest", Versions.clean(ver))
                            .put("current", cur).put("notes", mnotes).put("size", msize));
                    return;
                }
                c.disconnect();
                // 2) otherwise the latest GitHub release
                c = open("https://api.github.com/repos/" + repo + "/releases/latest");
                c.setRequestProperty("Accept", "application/vnd.github+json");
                int http = c.getResponseCode();
                String current = versionName();
                if (http == 404) {                    // the repository has no release yet
                    emit(new JSONObject().put("stage", "checked").put("newer", false).put("none", true).put("current", current));
                    return;
                }
                if (http == 403 || http == 429) { error("rate", ""); return; }
                if (http != 200) { error("http", String.valueOf(http)); return; }
                JSONObject r = new JSONObject(read(c.getInputStream(), 2_000_000));
                String tag = r.optString("tag_name", ""), notes = r.optString("body", "");
                if (notes.length() > 500) notes = notes.substring(0, 500) + "…";
                String url = null; long size = 0;
                JSONArray assets = r.optJSONArray("assets");
                for (int i = 0; assets != null && i < assets.length(); i++) {
                    JSONObject a = assets.getJSONObject(i);
                    if (a.optString("name", "").toLowerCase(Locale.US).endsWith(".apk")) {
                        url = a.optString("browser_download_url", null); size = a.optLong("size", 0); break;
                    }
                }
                boolean newer = Versions.compare(tag, current) > 0;
                String prefix = ("https://github.com/" + repo + "/releases/download/").toLowerCase(Locale.US);
                boolean okUrl = url != null && url.toLowerCase(Locale.US).startsWith(prefix);
                if (newer && !okUrl) { error("noapk", Versions.clean(tag)); return; }
                apkUrl = newer ? url : null; apkSize = size;
                emit(new JSONObject().put("stage", "checked").put("newer", newer).put("latest", Versions.clean(tag))
                        .put("current", current).put("notes", notes).put("size", size));
            } catch (IOException e) {
                error("net", "");
            } catch (JSONException | RuntimeException e) {
                error("http", "bad answer");
            } finally {
                if (c != null) c.disconnect();
                busy = false;
            }
        }, "kk-update-check").start();
    }

    void download() {
        if (busy) return;
        final String url = apkUrl;
        if (url == null) { error("nocheck", ""); return; }
        busy = true;
        new Thread(() -> {
            File f = new File(act.getCacheDir(), "update.apk");
            HttpURLConnection c = null;
            try {
                c = open(url);
                int http = c.getResponseCode();
                if (http != 200) { error("http", String.valueOf(http)); return; }
                long total = c.getContentLengthLong();
                if (total <= 0) total = apkSize;
                if (total > MAX_APK) { error("bad", "too big"); return; }
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
                    byte[] buf = new byte[65536];
                    long done = 0; int n, last = -1;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n); done += n;
                        if (done > MAX_APK) throw new IOException("too big");
                        int pct = total > 0 ? (int) Math.min(100, done * 100 / total) : 0;
                        if (pct >= last + 2 || (pct == 100 && last != 100)) { last = pct; emit(new JSONObject().put("stage", "progress").put("pct", pct)); }
                    }
                }
                // it must be this very app in a newer version; the signature is checked by Android when it installs
                PackageInfo pi = act.getPackageManager().getPackageArchiveInfo(f.getPath(), 0);
                if (pi == null || !act.getPackageName().equals(pi.packageName)) { error("bad", "not this app"); return; }
                if (code(pi) <= versionCode()) { error("bad", "not newer"); return; }
                install(f);
            } catch (IOException e) {
                error("net", "");
            } catch (JSONException | RuntimeException e) {
                error("install", String.valueOf(e.getMessage()));
            } finally {
                if (c != null) c.disconnect();
                busy = false;
            }
        }, "kk-update-download").start();
    }

    private void install(File f) throws IOException, JSONException {
        PackageInstaller installer = act.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(act.getPackageName());
        params.setSize(f.length());
        int id = installer.createSession(params);
        PackageInstaller.Session session = installer.openSession(id);
        boolean committed = false;
        try {
            try (OutputStream out = session.openWrite("update.apk", 0, f.length()); InputStream in = new FileInputStream(f)) {
                byte[] buf = new byte[65536]; int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                session.fsync(out);
            }
            Intent back = new Intent(act, MainActivity.class).setAction(ACTION_STATUS);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent result = PendingIntent.getActivity(act, id, back, flags);
            emit(new JSONObject().put("stage", "installing"));
            session.commit(result.getIntentSender());
            committed = true;
        } finally {
            if (!committed) { try { session.abandon(); } catch (RuntimeException ignored) { } }
            session.close();
        }
    }

    /** The system installer reports here (MainActivity.onNewIntent). */
    @SuppressWarnings("deprecation")
    void onStatus(Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        try {
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);     // the system's "install this update?" screen
                if (confirm == null) { error("install", "no confirmation screen"); return; }
                act.startActivity(confirm);
                emit(new JSONObject().put("stage", "confirm"));
            } else if (status == PackageInstaller.STATUS_SUCCESS) {
                emit(new JSONObject().put("stage", "done"));
            } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
                emit(new JSONObject().put("stage", "cancelled"));
            } else if (status == PackageInstaller.STATUS_FAILURE_CONFLICT || status == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE) {
                error("conflict", msg);
            } else if (status == PackageInstaller.STATUS_FAILURE_STORAGE) {
                error("storage", msg);
            } else {
                error("install", msg);
            }
        } catch (JSONException | RuntimeException e) {
            error("install", String.valueOf(e.getMessage()));
        }
    }

    private static String read(InputStream in, int limit) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384]; int n;
            while ((n = s.read(buf)) > 0) { out.write(buf, 0, n); if (out.size() > limit) throw new IOException("answer too large"); }
            return out.toString("UTF-8");
        }
    }
}
