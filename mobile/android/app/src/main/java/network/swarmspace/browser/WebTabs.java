package network.swarmspace.browser;

import android.annotation.SuppressLint;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Message;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.GeolocationPermissions;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.appcompat.app.AlertDialog;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The ordinary web's pages, each in a view of its own over SWARM's page, which goes on beneath.
 * They run under a profile of their own: other cookies, other storage and other processes
 * than SWARM's, and nothing of the app within their reach. A web view that can't keep them apart
 * like that shows none, and links go to the person's browser as before.
 */
final class WebTabs {

    private static final String PROFILE = "web";
    /** A tab that was just opened by a website and has not said where it goes. */
    private static final String BLANK = "about:blank";
    /** Websites take much memory. The ones not seen for longest are put away, and come back when shown. */
    private static final int MAX_LIVE = 5;

    private static final class Site {

        final WebView view;
        boolean loading;
        /** What the address bar says: only ever an address that the view is really at. */
        String address = "";

        Site(WebView view) {
            this.view = view;
        }
    }

    private final MainActivity activity;
    private final BrowserTabs tabs;
    private final Library library;
    /** The one shown last is at the end. */
    private final LinkedHashMap<Tabs.Tab, Site> live = new LinkedHashMap<>();
    private final Map<Tabs.Tab, Bundle> away = new HashMap<>();
    private Tabs.Tab shown;
    /** Not private for the tests. */
    AlertDialog question;
    /** The last address a website asked for that is not opened in its view. For the tests. */
    volatile Uri turnedAway;

    WebTabs(MainActivity activity, BrowserTabs tabs, Library library) {
        this.activity = activity;
        this.tabs = tabs;
        this.library = library;
    }

    static boolean canProtect() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE);
    }

    private ViewGroup screen() {
        return (ViewGroup) activity.getBridge().getWebView().getParent();
    }

    /** The view on screen, or null while SWARM is. */
    WebView view() {
        Site site = shown == null ? null : live.get(shown);
        return site == null ? null : site.view;
    }

    void show(Tabs.Tab tab) {
        hide();
        Site site = live.remove(tab);
        if (site == null) {
            site = new Site(view(tab));
            Bundle state = away.remove(tab);
            if (state == null || site.view.restoreState(state) == null) site.view.loadUrl(tab.path());
        }
        put(tab, site);
    }

    private void put(Tabs.Tab tab, Site site) {
        live.put(tab, site);
        shown = tab;
        if (site.view.getParent() == null) screen().addView(site.view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        site.view.setVisibility(View.VISIBLE);
        site.view.onResume();
        site.view.requestFocus();
        // Hidden, not removed: peers and calls go on, as in any browser's tab behind another.
        activity.getBridge().getWebView().setVisibility(View.INVISIBLE);
        tell(tab, site);
        if (live.size() > MAX_LIVE) {
            Tabs.Tab oldest = live.keySet().iterator().next();
            Bundle state = new Bundle();
            live.get(oldest).view.saveState(state);
            drop(oldest);
            away.put(oldest, state);
        }
    }

    /** Leaves the web for SWARM's page. */
    void hide() {
        if (shown == null) return;
        activity.chrome.leaveFullScreen();
        if (question != null) question.dismiss();
        Site site = live.get(shown);
        shown = null;
        if (site != null) {
            site.view.setVisibility(View.INVISIBLE);
            site.view.onPause();
        }
        WebView page = activity.getBridge().getWebView();
        page.setVisibility(View.VISIBLE);
        page.requestFocus();
    }

    void load(String url) {
        if (view() != null) view().loadUrl(url);
    }

    boolean step(int by) {
        WebView view = view();
        if (view == null || !view.canGoBackOrForward(by)) return false;
        view.goBackOrForward(by);
        return true;
    }

    boolean canGoForward() {
        return view() != null && view().canGoForward();
    }

    /** Ends a closed tab's page. */
    void drop(Tabs.Tab tab) {
        away.remove(tab);
        Site site = live.remove(tab);
        if (site == null) return;
        if (site.view.getParent() != null) ((ViewGroup) site.view.getParent()).removeView(site.view);
        site.view.destroy();
    }

    void end() {
        if (question != null) question.dismiss();
        for (Tabs.Tab tab : live.keySet().toArray(new Tabs.Tab[0])) drop(tab);
    }

    private void tell(Tabs.Tab tab, Site site) {
        if (tab == shown) activity.bar.showAddress(site.address, site.loading);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView view(Tabs.Tab tab) {
        WebView view = new WebView(activity);
        // Before anything else is asked of the view.
        WebViewCompat.setProfile(view, PROFILE);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setSupportMultipleWindows(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        view.setWebViewClient(new Client(tab));
        view.setWebChromeClient(new Chrome(tab));
        view.setDownloadListener((url, agent, disposition, type, length) -> askToDownload(tab, Uri.parse(url)));
        return view;
    }

    /** The person's browser saves files. A website can start one by itself, so it leaves the app only on a yes. */
    void askToDownload(Tabs.Tab tab, Uri url) {
        if (tab != shown || question != null || !Address.isSystemLink(url)) return;
        question = new AlertDialog.Builder(activity)
            .setTitle(R.string.web_download)
            .setMessage(activity.getString(R.string.web_download_about, url.getHost()))
            .setPositiveButton(R.string.web_download_yes, (dialog, which) -> leaveFor(tab, () ->
                activity.bar.say(AppPage.openOutside(activity, url) ? R.string.bar_opened_outside : R.string.bar_nothing_opens)))
            .setNegativeButton(android.R.string.cancel, null)
            .setOnDismissListener((dialog) -> question = null)
            .show();
    }

    /** Does something in place of opening a page, and closes the tab when it was opened only for that. */
    private void leaveFor(Tabs.Tab tab, Runnable action) {
        // Not from within the view's own call, which would outlive the view.
        activity.bar.later(() -> {
            if (!tabs.tabs.all().contains(tab)) return;
            if (tab.path().equals(BLANK)) tabs.close(tab);
            action.run();
        });
    }

    private final class Client extends WebViewClient {

        private final Tabs.Tab tab;
        /** The page last asked for encrypted. Sent back to the plain one, it would go round for ever. */
        private String secured;

        Client(Tabs.Tab tab) {
            this.tab = tab;
        }

        private Site site() {
            return live.get(tab);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            String kind = url.getScheme();
            if (!request.isForMainFrame()) return !("https".equals(kind) || "http".equals(kind) || "about".equals(kind));
            String path = Address.linkPath(url);
            boolean here = path == null && Address.opensHere(url);
            if (here && "https".equals(kind)) return false;
            if (here) {
                String secure = Address.secure(url).toString();
                if (secure.equals(secured)) activity.bar.say(R.string.web_not_secure);
                else view.loadUrl(secure);
                secured = secure;
                return true;
            }
            // Only a tap leads into SWARM or another app, never a website by itself.
            if (request.hasGesture() && tab == shown) {
                leaveFor(tab, () -> {
                    if (path != null) tabs.openTab(path);
                    else AppPage.openOutside(activity, url);
                });
            }
            turnedAway = url;
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            Site site = site();
            if (site == null) return;
            site.loading = true;
            site.address = BLANK.equals(url) ? "" : url;
            tell(tab, site);
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            Site site = site();
            if (site == null || !Address.isWeb(url)) return;
            secured = null;
            site.address = url;
            tab.entry().path = url;
            if (tab == shown) library.visited(url);
            tabs.changed();
            tell(tab, site);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            Site site = site();
            if (site == null) return;
            site.loading = false;
            tell(tab, site);
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            if (tab == shown) activity.bar.say(R.string.web_not_secure);
        }

        /** Without this the whole app would end with it. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            boolean here = tab == shown;
            drop(tab);
            if (here) {
                activity.bar.say(R.string.web_stopped);
                activity.bar.later(() -> tabs.close(tab));
            }
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {

        private final Tabs.Tab tab;

        Chrome(Tabs.Tab tab) {
            this.tab = tab;
        }

        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message result) {
            if (!isUserGesture || tab != shown) return false;
            Tabs.Tab opened = tabs.addFrom(tab, BLANK);
            if (opened == null) return false;
            Site site = new Site(view(opened));
            hide();
            put(opened, site);
            tabs.tabs.active = opened;
            tabs.changed();
            ((WebView.WebViewTransport) result.obj).setWebView(site.view);
            result.sendToTarget();
            return true;
        }

        @Override
        public void onCloseWindow(WebView view) {
            if (tab.from != null) leaveFor(tab, () -> tabs.close(tab));
        }

        /** A page out of sight may not put a question over another. Shown ones are Android's own, which name the website. */
        private boolean quiet(JsResult result) {
            if (tab == shown) return false;
            result.cancel();
            return true;
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
            return quiet(result);
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
            return quiet(result);
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String value, JsPromptResult result) {
            return quiet(result);
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            callback.invoke(origin, false, false);
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> chosen, FileChooserParams asked) {
            return tab == shown && activity.chrome.onShowFileChooser(view, chosen, asked);
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (tab == shown) activity.chrome.onShowCustomView(view, callback);
            else callback.onCustomViewHidden();
        }

        @Override
        public void onHideCustomView() {
            activity.chrome.onHideCustomView();
        }
    }
}
