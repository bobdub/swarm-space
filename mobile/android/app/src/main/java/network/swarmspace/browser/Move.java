package network.swarmspace.browser;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.util.Log;
import android.view.View;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.webkit.WebViewCompat;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Set;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Copies the account from the hosted address to the app's own before anything else
 * starts, as desktop/src/move/move.cjs does, with the same page
 * (desktop/src/move/page/swarm-move.html). It needs no network and reaches nobody.
 */
final class Move {

    private static final String TAG = "SwarmMove";
    private static final String PAGE = "/swarm-move.html";
    /** Most moves are over before a screen would help. */
    private static final long SHOW_MS = 1500;
    /** A page that is gone has its settings written to the phone at once, but doesn't say when that is done. */
    private static final long WRITE_MS = 1000;

    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView here;
    private WebView there;
    private boolean over;

    Move(Activity activity) {
        this.activity = activity;
    }

    /** Gives what the page reports: `moved`, or `failed` with a reason. Never after `stop`. */
    void start(Consumer<JSONObject> then) {
        FrameLayout screen = new FrameLayout(activity);
        screen.setBackgroundColor(0xFF14161C);
        activity.setContentView(screen);
        here = page(() -> report(then, failure("the page stopped")));
        here.setVisibility(View.INVISIBLE);
        screen.addView(here);
        main.postDelayed(() -> {
            if (here != null) here.setVisibility(View.VISIBLE);
        }, SHOW_MS);

        here.getSettings().setSupportMultipleWindows(true);
        here.getSettings().setJavaScriptCanOpenWindowsAutomatically(true);
        here.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message result) {
                there = page(() -> report(then, failure("the old page stopped")));
                screen.addView(there, 0, new FrameLayout.LayoutParams(1, 1));
                ((WebView.WebViewTransport) result.obj).setWebView(there);
                result.sendToTarget();
                return true;
            }
        });
        WebViewCompat.addWebMessageListener(here, "swarmMove", Set.of(Home.OWN), (view, message, source, isMainFrame, answer) -> {
            try {
                report(then, new JSONObject(message.getData()));
            } catch (JSONException broken) {
                report(then, failure(broken.toString()));
            }
        });
        String question = "{ from: '" + Home.HOSTED + "', free: " + activity.getFilesDir().getUsableSpace() + " }";
        open(here, Home.OWN, "moveHere(" + question + ").then((result) => swarmMove.postMessage(JSON.stringify(result)))");
    }

    private void report(Consumer<JSONObject> then, JSONObject result) {
        if (over) return;
        Log.i(TAG, result.toString());
        stop();
        main.postDelayed(() -> {
            if (!activity.isDestroyed() && !activity.isFinishing()) then.accept(result);
        }, WRITE_MS);
    }

    private static JSONObject failure(String why) {
        try {
            return new JSONObject().put("failed", why);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** What was copied so far is cleared by the next try. */
    void stop() {
        over = true;
        for (WebView page : new WebView[] { there, here }) if (page != null) page.destroy();
        there = null;
        here = null;
    }

    /** Deletes everything kept at one address, for a member who deleted the account. */
    static void forget(Activity activity, String origin, Runnable then) {
        Move move = new Move(activity);
        WebView page = move.page(() -> Log.w(TAG, "The other copy was not deleted: the page stopped"));
        WebViewCompat.addWebMessageListener(page, "swarmMove", Set.of(origin), (view, message, source, isMainFrame, answer) -> {
            if (message.getData() == null || !message.getData().isEmpty()) Log.w(TAG, "The other copy was not deleted: " + message.getData());
            else then.run();
            view.post(view::destroy);
        });
        move.open(page, origin, "forget().then(() => swarmMove.postMessage(''), (error) => swarmMove.postMessage(String(error)))");
    }

    private void open(WebView page, String origin, String script) {
        page.setTag(script);
        page.loadUrl(origin + PAGE);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView page(Runnable gone) {
        WebView page = new WebView(activity);
        WebSettings settings = page.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        page.setBackgroundColor(0xFF14161C);
        page.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String origin = url.getScheme() + "://" + url.getAuthority();
                if (!PAGE.equals(url.getPath()) || !(Home.OWN.equals(origin) || Home.HOSTED.equals(origin))) return OfflineCopy.refusal(404, "Not Found");
                try (InputStream html = activity.getAssets().open("swarm-move.html")) {
                    return new WebResourceResponse("text/html", "utf-8", new ByteArrayInputStream(OfflineCopy.readAll(html)));
                } catch (IOException broken) {
                    throw new IllegalStateException(broken);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                Object script = view.getTag();
                view.setTag(null);
                if (script != null) view.evaluateJavascript(script + "; 0", null);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                gone.run();
                return true;
            }
        });
        return page;
    }
}
