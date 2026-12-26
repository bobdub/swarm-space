package network.swarmspace.browser;

import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

/** Capacitor asks for the camera and microphone and opens files; this adds full screen, which it turns away. */
final class AppChrome extends BridgeWebChromeClient {

    private final MainActivity activity;
    private View shown;
    private CustomViewCallback whenHidden;

    AppChrome(Bridge bridge, MainActivity activity) {
        super(bridge);
        this.activity = activity;
    }

    @Override
    public void onShowCustomView(View view, CustomViewCallback callback) {
        if (shown != null) {
            callback.onCustomViewHidden();
            return;
        }
        shown = view;
        whenHidden = callback;
        window().addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WindowInsetsControllerCompat bars = bars();
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
    }

    @Override
    public void onHideCustomView() {
        if (shown == null) return;
        window().removeView(shown);
        bars().show(WindowInsetsCompat.Type.systemBars());
        shown = null;
        whenHidden.onCustomViewHidden();
    }

    /** True if there was a full screen view to leave. */
    boolean leaveFullScreen() {
        if (shown == null) return false;
        onHideCustomView();
        return true;
    }

    private FrameLayout window() {
        return (FrameLayout) activity.getWindow().getDecorView();
    }

    private WindowInsetsControllerCompat bars() {
        return WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView());
    }
}
