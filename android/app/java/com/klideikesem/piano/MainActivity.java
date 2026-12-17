package com.klideikesem.piano;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * קלידי קסם: a single full-screen WebView.
 *
 * The web app is served from the APK's assets under the fake origin https://com.klideikesem.piano/ so that
 *  - the page is a secure context (the microphone needs one), and
 *  - the embedded YouTube player receives a Referer that names this app, as YouTube requires.
 */
public class MainActivity extends Activity {

    private static final String HOST = "com.klideikesem.piano";
    private static final String ORIGIN = "https://" + HOST;
    private static final int REQ_MIC = 41;
    private static final int BG = 0xFF17123F;

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put("html", "text/html"); MIME.put("js", "application/javascript"); MIME.put("css", "text/css");
        MIME.put("json", "application/json"); MIME.put("svg", "image/svg+xml"); MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg"); MIME.put("jpeg", "image/jpeg"); MIME.put("webp", "image/webp");
        MIME.put("woff2", "font/woff2"); MIME.put("woff", "font/woff"); MIME.put("wav", "audio/wav");
        MIME.put("mp3", "audio/mpeg"); MIME.put("txt", "text/plain"); MIME.put("ico", "image/x-icon");
    }

    private WebView web;
    private ClipboardManager clipboard;
    private PermissionRequest pendingMic;
    private volatile String pendingShare;
    private volatile boolean pageReady;
    private final String token = newToken();
    private Updater updater;
    private final Handler ui = new Handler(Looper.getMainLooper());

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        updater = new Updater(this, getString(R.string.update_repo), json -> ui.post(() -> {
            if (web != null && pageReady) web.evaluateJavascript("window.KK&&KK.onUpdate&&KK.onUpdate(" + json + ")", null);
        }));

        web = new WebView(this);
        web.setBackgroundColor(BG);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setHapticFeedbackEnabled(false);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);                       // localStorage: stars, settings, learned songs
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);       // the app starts the video after "listen" is tapped
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(true);                  // so target=_blank links reach onCreateWindow
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);   // the YouTube player keeps its own cookies

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());

        // a share is consumed once: not again after rotation-less recreation or when reopened from "recents"
        Intent launch = getIntent();
        boolean fromHistory = launch != null && (launch.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (savedInstanceState == null && !fromHistory) pendingShare = sharedText(launch);
        setIntent(new Intent(this, MainActivity.class));
        web.loadUrl(ORIGIN + "/index.html");
        immersive();
        // the bars come back with the soft keyboard; hide them again a moment after they reappear
        getWindow().getDecorView().setOnSystemUiVisibilityChangeListener(v -> {
            if ((v & View.SYSTEM_UI_FLAG_FULLSCREEN) == 0) ui.postDelayed(this::immersive, 2500);
        });
    }

    /* ------------------------------------------------------------------ lifecycle */

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null && Updater.ACTION_STATUS.equals(intent.getAction())) { updater.onStatus(intent); return; }
        String text = sharedText(intent);
        if (text == null) return;
        if (pageReady) web.evaluateJavascript("window.KK&&KK.onShare&&KK.onShare(" + JSONObject.quote(text) + ")", null);
        else pendingShare = text;
    }

    @Override
    protected void onPause() {
        if (pageReady) web.evaluateJavascript("window.KK&&KK.onPause&&KK.onPause()", null);
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (pageReady) web.evaluateJavascript("window.KK&&KK.onResume&&KK.onResume()", null);
        immersive();
    }

    @Override
    protected void onDestroy() {
        if (pendingMic != null) { try { pendingMic.deny(); } catch (RuntimeException ignored) { } pendingMic = null; }
        if (web != null) { web.stopLoading(); web.destroy(); web = null; }
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    @SuppressWarnings("deprecation")
    private void immersive() {
        if (web == null) return;
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    /** Back goes through the web app first (close sheet, leave song, go home); it leaves the app only from the home screen. */
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (!pageReady || web == null) { super.onBackPressed(); return; }
        final boolean[] answered = { false };
        web.evaluateJavascript("(function(){try{return !!(window.KK&&KK.onBack&&KK.onBack());}catch(e){return false;}})()", value -> {
            if (answered[0]) return;
            answered[0] = true;
            if (!"true".equals(value)) moveTaskToBack(true);
        });
        ui.postDelayed(() -> { if (!answered[0]) { answered[0] = true; moveTaskToBack(true); } }, 1200);
    }

    /* ------------------------------------------------------------------ sharing from the YouTube app */

    private static String sharedText(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return null;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null) return null;
        String out = text.toString();
        return out.length() > 2000 ? out.substring(0, 2000) : out;
    }

    private void openExternal(Uri uri) {
        if (uri == null) return;
        String scheme = uri.getScheme();
        if (!"https".equals(scheme) && !"http".equals(scheme)) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException | SecurityException ignored) { }
    }

    private static boolean isApp(Uri u) {
        return u != null && "https".equals(u.getScheme()) && HOST.equalsIgnoreCase(u.getHost());
    }

    private static String newToken() {
        byte[] b = new byte[18];
        new SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(Locale.US, "%02x", x & 0xff));
        return sb.toString();
    }

    /* ------------------------------------------------------------------ serving the bundled web app */

    private WebResourceResponse asset(String path) {
        if (path == null || path.isEmpty() || "/".equals(path)) path = "/index.html";
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        headers.put("X-Content-Type-Options", "nosniff");
        if (path.contains("..") || path.contains("\\") || path.contains("//")) return notFound(headers);
        int dot = path.lastIndexOf('.');
        String ext = dot >= 0 ? path.substring(dot + 1).toLowerCase(Locale.US) : "";
        String mime = MIME.get(ext);
        if (mime == null) mime = "application/octet-stream";
        boolean text = mime.startsWith("text/") || mime.endsWith("javascript") || mime.endsWith("json") || mime.endsWith("svg+xml");
        try {
            InputStream in = getAssets().open("web" + path);
            return new WebResourceResponse(mime, text ? "utf-8" : null, 200, "OK", headers, in);
        } catch (IOException e) {
            return notFound(headers);
        }
    }

    private static WebResourceResponse notFound(Map<String, String> headers) {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, new ByteArrayInputStream(new byte[0]));
    }

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            return isApp(u) ? asset(u.getPath()) : null;      // everything else (YouTube) goes to the network
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri u = request.getUrl();
            if (isApp(u)) return false;
            if (request.isForMainFrame()) { openExternal(u); return true; }   // never navigate the app away
            return false;                                                      // the YouTube iframe manages itself
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (url == null || !url.startsWith(ORIGIN)) return;
            pageReady = true;
            // the token is handed to the main frame only: the bridge ignores calls without it (e.g. from an iframe)
            view.evaluateJavascript("window.__kkToken='" + token + "';if(window.KK&&KK.onNativeReady)KK.onNativeReady();", null);
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            pageReady = false;
            ui.post(MainActivity.this::recreate);          // the renderer died (low memory): start clean instead of crashing
            return true;
        }
    }

    /* ------------------------------------------------------------------ microphone permission, popups */

    private final class Chrome extends WebChromeClient {
        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            ui.post(() -> {
                boolean audio = false;
                for (String r : request.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) audio = true;
                if (!audio || !isApp(request.getOrigin())) { request.deny(); return; }       // only our own page, only the mic
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                } else {
                    if (pendingMic != null) pendingMic.deny();
                    pendingMic = request;
                    requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, REQ_MIC);
                }
            });
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (request == pendingMic) pendingMic = null;
        }

        /** Links that want a new window (YouTube logo, "watch on YouTube") open outside the app. */
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            if (!isUserGesture || resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) return false;
            final WebView catcher = new WebView(MainActivity.this);
            catcher.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest rq) {
                    openExternal(rq.getUrl());
                    ui.post(v::destroy);
                    return true;
                }
            });
            ((WebView.WebViewTransport) resultMsg.obj).setWebView(catcher);
            resultMsg.sendToTarget();
            return true;
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage m) {
            return true;
        }

        @Override
        public Bitmap getDefaultVideoPoster() {
            return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_MIC || pendingMic == null) return;
        PermissionRequest request = pendingMic;
        pendingMic = null;
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        try {
            if (granted) request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
            else request.deny();
        } catch (RuntimeException ignored) { }
    }

    /* ------------------------------------------------------------------ JavaScript bridge */

    /** Called from the page's JavaScript on a background thread. Every call must carry the session token. */
    private final class Bridge {
        private boolean ok(String t) { return token.equals(t); }

        @JavascriptInterface
        public String getSharedText(String t) {
            if (!ok(t)) return "";
            String s = pendingShare;
            pendingShare = null;
            return s == null ? "" : s;
        }

        @JavascriptInterface
        public String getClipboard(String t) {
            if (!ok(t)) return "";
            try {
                ClipData clip = clipboard.getPrimaryClip();
                if (clip == null || clip.getItemCount() == 0) return "";
                CharSequence cs = clip.getItemAt(0).coerceToText(MainActivity.this);
                String out = cs == null ? "" : cs.toString();
                return out.length() > 2000 ? out.substring(0, 2000) : out;
            } catch (RuntimeException e) {
                return "";
            }
        }

        @JavascriptInterface
        public void copyText(String t, String text) {
            if (!ok(t) || text == null) return;
            ui.post(() -> {
                try { clipboard.setPrimaryClip(ClipData.newPlainText("קלידי קסם", text)); } catch (RuntimeException ignored) { }
            });
        }

        @JavascriptInterface
        public void setKeepScreenOn(String t, boolean on) {
            if (!ok(t)) return;
            ui.post(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void openExternal(String t, String url) {
            if (!ok(t) || url == null) return;
            ui.post(() -> MainActivity.this.openExternal(Uri.parse(url)));
        }

        /** {"version","code","repo","updates"} */
        @JavascriptInterface
        public String appInfo(String t) { return ok(t) ? updater.info() : "{}"; }

        /** answers arrive through KK.onUpdate({stage: ...}) */
        @JavascriptInterface
        public void checkUpdate(String t) { if (ok(t)) updater.check(); }

        @JavascriptInterface
        public void downloadUpdate(String t) { if (ok(t)) updater.download(); }
    }
}
