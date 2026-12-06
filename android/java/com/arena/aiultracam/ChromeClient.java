package com.arena.aiultracam;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

public class ChromeClient extends WebChromeClient {
    private final MainActivity activity;
    private ValueCallback<Uri[]> fileCallback;

    ChromeClient(MainActivity activity) {
        this.activity = activity;
    }

    /** Grant every WebView permission request (camera, mic…) — the app itself holds CAMERA. */
    @Override
    public void onPermissionRequest(PermissionRequest request) {
        request.grant(request.getResources());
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
