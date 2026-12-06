package com.arena.aiultracam;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

import java.util.Arrays;
import java.util.List;

/**
 * Grants WebView permission requests (camera…) — but only grants VIDEO_CAPTURE
 * once the app itself actually holds the CAMERA runtime permission; otherwise
 * WebView's grant silently fails and getUserMedia errors out.
 */
public class ChromeClient extends WebChromeClient {
    private final MainActivity activity;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingCamera;

    ChromeClient(MainActivity activity) {
        this.activity = activity;
    }

    @Override
    public void onPermissionRequest(final PermissionRequest request) {
        List<String> res = Arrays.asList(request.getResources());
        boolean wantsCamera = res.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
        boolean cameraGranted = activity.checkSelfPermission(Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED;

        if (wantsCamera && !cameraGranted) {
            pendingCamera = request;
            activity.requestPermissions(new String[]{Manifest.permission.CAMERA},
                    MainActivity.REQ_CAMERA);
            return;
        }
        request.grant(request.getResources());
    }

    /** Called from MainActivity.onRequestPermissionsResult. */
    void onCameraPermissionResult(boolean granted) {
        PermissionRequest r = pendingCamera;
        pendingCamera = null;
        if (r == null) return;
        if (granted) r.grant(r.getResources());
        else r.deny();
    }

    /** <input type="file"> support so "enhance existing photo" works inside the APK. */
    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = callback;
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        activity.startActivityForResult(
                Intent.createChooser(intent, "وێنە هەڵبژێرە"), MainActivity.REQ_PICK_FILE);
        return true;
    }

    void deliverFileChooser(int resultCode, Intent data) {
        ValueCallback<Uri[]> callback = fileCallback;
        fileCallback = null;
        if (callback == null) return;
        Uri uri = null;
        if (resultCode == Activity.RESULT_OK && data != null) uri = data.getData();
        callback.onReceiveValue(uri != null ? new Uri[]{uri} : new Uri[0]);
    }
}
