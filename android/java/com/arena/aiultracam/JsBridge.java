package com.arena.aiultracam;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import java.io.OutputStream;

/**
 * JS bridge exposed to the web app as window.AndroidCamera.
 * save(base64jpeg) writes the photo into the device gallery via MediaStore
 * (Pictures/AI UltraCam) — no storage permission needed on Android 10+.
 */
public class JsBridge {
    private final Activity activity;

    public JsBridge(Activity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public String save(String base64) {
        try {
            byte[] bytes = Base64.decode(base64, Base64.NO_WRAP);
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME,
                    "AI-UltraCam-" + System.currentTimeMillis() + ".jpg");
            cv.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
            if (Build.VERSION.SDK_INT >= 29) {
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, "Pictures/AI UltraCam");
                cv.put(MediaStore.MediaColumns.IS_PENDING, 1);
            }
            ContentResolver cr = activity.getContentResolver();
            Uri uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) return "err:insert";
            OutputStream os = cr.openOutputStream(uri);
            if (os == null) return "err:stream";
            os.write(bytes);
            os.flush();
            os.close();
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(uri, done, null, null);
            }
            return "ok";
        } catch (Throwable t) {
            return "err:" + t.getClass().getSimpleName();
        }
    }
}
