package app.drift.ambient;

import android.util.Log;
import android.webkit.JavascriptInterface;

/**
 * What the page sees as `window.DriftNative`. It has the shape the page's native backend expects
 * (engine2.js, DriftEngine.createNativeBackend). Calls arrive on a WebView thread, not the UI thread.
 * Nothing here may throw into the page, so every method catches and returns a harmless value.
 */
final class DriftBridge {
    private static final String TAG = "Drift";
    private static volatile String loadError = null;

    static {
        try {
            Class.forName(NativeAudio.class.getName());
        } catch (Throwable t) {
            loadError = String.valueOf(t);
            Log.e(TAG, "native library did not load", t);
        }
    }

    @JavascriptInterface
    public int create(int wantedRate, double rtS, double rtL, double dampS, double dampL, double gainS, double gainL) {
        try {
            return NativeAudio.create(wantedRate, rtS, rtL, dampS, dampL, gainS, gainL);
        } catch (Throwable t) {
            Log.e(TAG, "create", t);
            return -99;
        }
    }

    @JavascriptInterface
    public boolean start() {
        try {
            return NativeAudio.start();
        } catch (Throwable t) {
            Log.e(TAG, "start", t);
            return false;
        }
    }

    @JavascriptInterface
    public void pause() {
        try {
            NativeAudio.pause();
        } catch (Throwable t) {
            Log.e(TAG, "pause", t);
        }
    }

    @JavascriptInterface
    public void destroy() {
        try {
            NativeAudio.destroy();
        } catch (Throwable t) {
            Log.e(TAG, "destroy", t);
        }
    }

    @JavascriptInterface
    public int send(String csv) {
        try {
            return NativeAudio.send(csv);
        } catch (Throwable t) {
            return 0;
        }
    }

    @JavascriptInterface
    public double now() {
        try {
            return NativeAudio.now();
        } catch (Throwable t) {
            return 0;
        }
    }

    @JavascriptInterface
    public int underruns() {
        try {
            return NativeAudio.underruns();
        } catch (Throwable t) {
            return -1;
        }
    }

    @JavascriptInterface
    public double cpuMs() {
        try {
            return NativeAudio.cpuMs();
        } catch (Throwable t) {
            return -1;
        }
    }

    @JavascriptInterface
    public double blockMs() {
        try {
            return NativeAudio.blockMs();
        } catch (Throwable t) {
            return 0;
        }
    }

    @JavascriptInterface
    public String info() {
        try {
            return NativeAudio.info();
        } catch (Throwable t) {
            return "native library not loaded: " + (loadError != null ? loadError : t);
        }
    }
}
