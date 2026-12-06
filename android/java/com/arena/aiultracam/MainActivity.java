package com.arena.aiultracam;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Serves the bundled web app over a virtual HTTPS origin
 * (https://appassets.androidplatform.net/assets/…) using the same pattern as
 * androidx.webkit WebViewAssetLoader (hand-rolled, no external dependency).
 *
 * getUserMedia / camera in WebView requires a SECURE CONTEXT — file:// is not
 * one, so the app must be served over https://. This mirrors what
 * Capacitor / jcesarmobile/can-i-use-on-webview do.
 */
public class MainActivity extends Activity {
    static final int REQ_PICK_FILE = 42;
    static final int REQ_CAMERA = 1;
    private static final String VIRTUAL_HOST = "appassets.androidplatform.net";
    private static final String START_URL =
            "https://" + VIRTUAL_HOST + "/assets/index.html";

    private WebView webView;
    private ChromeClient chromeClient;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window win = getWindow();
        win.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        win.getDecorView().setSystemUiVisibility(0x1716); // immersive sticky

        if (checkSelfPermission("android.permission.CAMERA") != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{"android.permission.CAMERA"}, REQ_CAMERA);
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#05070D"));
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return intercept(request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (VIRTUAL_HOST.equals(url.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (Exception ignored) {
                }
                return true;
            }
        });
        webView.setWebChromeClient(chromeClient = new ChromeClient(this));
        webView.addJavascriptInterface(new JsBridge(this), "AndroidCamera");
        webView.loadUrl(START_URL);
    }

    /** Serve bundled assets under /assets/ of the virtual https origin. */
    private WebResourceResponse intercept(WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!VIRTUAL_HOST.equals(url.getHost())) return null;
        if (request.getMethod() != null && !"GET".equals(request.getMethod())) return null;
        String path = url.getPath();
        if (path == null || path.isEmpty() || path.equals("/")) path = "/index.html";
        if (!path.startsWith("/assets/")) return null;
        String asset = path.substring("/assets/".length());
        if (asset.isEmpty()) asset = "index.html";
        try {
            InputStream is = getAssets().open(asset);
            Map<String, String> headers = new HashMap<>();
            headers.put("Access-Control-Allow-Origin", "*");
            headers.put("Cache-Control", "no-cache");
            return new WebResourceResponse(guessMime(asset), "utf-8", 200, "OK", headers, is);
        } catch (IOException e) {
            return null; // not a bundled asset — let WebView handle it
        }
    }

    private static String guessMime(String file) {
        String s = file.toLowerCase();
        if (s.endsWith(".html")) return "text/html";
        if (s.endsWith(".css")) return "text/css";
        if (s.endsWith(".js") || s.endsWith(".mjs")) return "text/javascript";
        if (s.endsWith(".json") || s.endsWith(".webmanifest") || s.endsWith(".map")) return "application/json";
        if (s.endsWith(".png")) return "image/png";
        if (s.endsWith(".jpg") || s.endsWith(".jpeg")) return "image/jpeg";
        if (s.endsWith(".webp")) return "image/webp";
        if (s.endsWith(".svg")) return "image/svg+xml";
        if (s.endsWith(".ico")) return "image/x-icon";
        if (s.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA && chromeClient != null && grantResults.length > 0) {
            chromeClient.onCameraPermissionResult(
                    grantResults[0] == PackageManager.PERMISSION_GRANTED);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_FILE && chromeClient != null) {
            chromeClient.deliverFileChooser(resultCode, data);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) webView.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }
}
