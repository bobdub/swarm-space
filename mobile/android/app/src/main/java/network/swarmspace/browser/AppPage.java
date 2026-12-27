package network.swarmspace.browser;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/** Keeps the app's window on SWARM, from the copy on this phone. Every other link opens in a tab of its own (WebTabs), or in another app. */
final class AppPage extends BridgeWebViewClient {

    private final MainActivity activity;
    private final Connection connection;

    AppPage(Bridge bridge, MainActivity activity, Connection connection) {
        super(bridge);
        this.activity = activity;
        this.connection = connection;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        // Capacitor serves the app's own files under these paths. SWARM never asks for them.
        String path = request.getUrl().getPath();
        if (path != null && path.startsWith("/_capacitor_")) return OfflineCopy.refusal(403, "Forbidden");
        return connection.answer(request);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        // Something embedded, such as a project's app, can't start other programs.
        if (!request.isForMainFrame()) return !("https".equals(url.getScheme()) || "http".equals(url.getScheme()) || "about".equals(url.getScheme()));
        if (Address.isApp(url)) return false;
        String path = Address.pathOf(url);
        if (path != null) activity.tabs.open(path);
        else if (Address.opensHere(url)) activity.tabs.openWeb(url);
        else openOutside(activity, url);
        return true;
    }

    /** False when nothing on the phone opens it. */
    static boolean openOutside(MainActivity activity, Uri url) {
        if (!Address.isSystemLink(url)) return false;
        try {
            activity.startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
            return true;
        } catch (ActivityNotFoundException nothingOpensIt) {
            return false; // the page stays as it is
        }
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap favicon) {
        super.onPageStarted(view, url, favicon);
        activity.tabs.pageLoads();
        activity.tabs.showPage(url);
    }

    /** Also called when the app's router moves to another page. */
    @Override
    public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
        super.doUpdateVisitedHistory(view, url, isReload);
        activity.tabs.showPage(url);
        activity.tabs.pageMoved();
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        activity.tabs.pageLoaded();
        activity.tabs.showPage(view.getUrl());
        if (!Address.isApp(Uri.parse(url))) return;
        connection.save();
        activity.update.look();
        activity.followWipe();
    }

    /** Android ends the page's process when memory runs out. Start again rather than close. */
    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        super.onRenderProcessGone(view, detail);
        if (!activity.isFinishing() && !activity.isDestroyed()) activity.recreate();
        return true;
    }
}
