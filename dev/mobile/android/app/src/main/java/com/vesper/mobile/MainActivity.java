package com.vesper.mobile;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.Comparator;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Vesper on Android: the same Rust backend the desktop runs, shipped as an executable inside the APK
 * (libvesper.so, started from the native library directory), and the same web UI, served by it on
 * loopback and shown in a WebView. Everything here is local to the phone: its own database, its own
 * scratchpad. Nothing leaves the device.
 */
public class MainActivity extends Activity {
    private static final int PORT = 7780;
    private static final String BASE = "http://127.0.0.1:" + PORT;
    private static final int PICK_FILE = 1;

    private WebView web;
    private TextView status;
    private Process server;
    private ValueCallback<Uri[]> chooser;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0b0b0f"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0b0b0f"));
        web.setVisibility(View.INVISIBLE);
        status = new TextView(this);
        status.setText("Starting Vesper…");
        status.setTextColor(Color.parseColor("#c9c9d4"));
        status.setTextSize(16);
        status.setGravity(Gravity.CENTER);
        status.setPadding(48, 48, 48, 48);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(status, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        // A debug build can be inspected from a computer (chrome://inspect, or adb forward + CDP).
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        // Never load arbitrary origins inside the privileged local WebView.
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        web.setWebViewClient(new WebViewClient() {
            private boolean local(Uri uri) {
                return "http".equals(uri.getScheme()) && "127.0.0.1".equals(uri.getHost())
                    && uri.getPort() == PORT && ("127.0.0.1:" + PORT).equals(uri.getEncodedAuthority());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !local(request.getUrl());
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!local(request.getUrl())) {
                    return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                        java.util.Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, request);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            // A photo or file for the UI's attach buttons: the system picker (camera and gallery included).
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                } catch (ActivityNotFoundException e) {
                    chooser = null;
                    return false;
                }
                return true;
            }
        });
        new Thread(this::boot, "vesper-boot").start();
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == PICK_FILE && chooser != null) {
            chooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            chooser = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (server != null) server.destroy();
    }

    /**
     * Any app on a phone can reach 127.0.0.1, so the backend asks for a key only this app knows: made
     * once per install, kept here, handed to the backend at start and to the WebView as a cookie.
     */
    private String shellKey() {
        SharedPreferences prefs = getSharedPreferences("vesper", MODE_PRIVATE);
        String key = prefs.getString("shell_key", null);
        if (key == null) {
            byte[] bytes = new byte[24];
            new SecureRandom().nextBytes(bytes);
            key = Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
            prefs.edit().putString("shell_key", key).apply();
        }
        return key;
    }

    private File log() { return new File(getFilesDir(), "vesper.log"); }

    private void boot() {
        try {
            if (!healthy()) {
                unpackUi();
                startServer();
                long until = System.currentTimeMillis() + 40_000;
                while (!healthy()) {
                    if (System.currentTimeMillis() > until) throw new IOException("the backend did not answer in 40 s");
                    if (server != null && !server.isAlive()) throw new IOException("the backend stopped (code " + server.exitValue() + ")");
                    Thread.sleep(300);
                }
            }
            runOnUiThread(() -> {
                // The backend answers only to this app: its WebView carries the key as a cookie.
                CookieManager cookies = CookieManager.getInstance();
                cookies.setAcceptCookie(true);
                cookies.setCookie(BASE, "vesper_shell=" + shellKey() + "; Path=/; HttpOnly");
                cookies.flush();
                web.loadUrl(BASE + "/");
                web.setVisibility(View.VISIBLE);
                status.setVisibility(View.GONE);
            });
        } catch (Exception e) {
            runOnUiThread(() -> status.setText("Vesper could not start:\n" + e.getMessage() + "\n\n" + tail(log(), 1500)));
        }
    }

    private boolean healthy() {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(BASE + "/health").openConnection();
            c.setConnectTimeout(400);
            c.setReadTimeout(800);
            return c.getResponseCode() == 200;
        } catch (IOException e) {
            return false;
        }
    }

    /** The UI bundle (assets/ui.zip) unpacked into the app's files, again only when the app was updated. */
    private void unpackUi() throws IOException {
        File ui = new File(getFilesDir(), "ui");
        File stamp = new File(ui, ".stamp");
        String version;
        try {
            version = String.valueOf(getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime);
        } catch (Exception e) {
            version = "0";
        }
        if (stamp.exists() && new String(Files.readAllBytes(stamp.toPath())).equals(version)) return;
        if (ui.exists()) {
            try (java.util.stream.Stream<java.nio.file.Path> walk = Files.walk(ui.toPath())) {
                walk.sorted(Comparator.reverseOrder()).map(java.nio.file.Path::toFile).forEach(File::delete);
            }
        }
        try (InputStream in = getAssets().open("ui.zip"); ZipInputStream zip = new ZipInputStream(in)) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                File out = new File(ui, e.getName());
                if (!out.getCanonicalPath().startsWith(ui.getCanonicalPath() + File.separator)) continue; // a zip never writes outside
                if (e.isDirectory()) { out.mkdirs(); continue; }
                out.getParentFile().mkdirs();
                try (FileOutputStream f = new FileOutputStream(out)) {
                    byte[] buf = new byte[65536];
                    for (int n; (n = zip.read(buf)) > 0; ) f.write(buf, 0, n);
                }
            }
        }
        Files.write(stamp.toPath(), version.getBytes());
    }

    private void startServer() throws IOException {
        File binary = new File(getApplicationInfo().nativeLibraryDir, "libvesper.so");
        if (!binary.exists()) throw new IOException("libvesper.so is not in this APK (" + binary + ")");
        ProcessBuilder pb = new ProcessBuilder(binary.getPath());
        pb.environment().put("VESPER_DATA_DIR", new File(getFilesDir(), "data").getPath());
        pb.environment().put("VESPER_UI_DIR", new File(getFilesDir(), "ui").getPath());
        pb.environment().put("VESPER_ADDR", "127.0.0.1:" + PORT);
        pb.environment().put("HOME", getFilesDir().getPath());
        pb.environment().put("TMPDIR", getCacheDir().getPath());
        pb.environment().put("VESPER_SHELL_KEY", shellKey());
        pb.environment().put("RUST_LOG", "info");
        pb.redirectErrorStream(true);
        pb.redirectOutput(ProcessBuilder.Redirect.appendTo(log()));
        server = pb.start();
    }

    private static String tail(File file, int max) {
        try {
            String text = new String(Files.readAllBytes(file.toPath()));
            return text.length() > max ? text.substring(text.length() - max) : text;
        } catch (IOException e) {
            return "(no log)";
        }
    }
}
