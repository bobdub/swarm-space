package network.swarmspace.browser;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebBackForwardList;
import android.webkit.WebHistoryItem;
import android.webkit.WebView;

/** Moves SWARM's one running page between the member's tabs, and websites over it. See Tabs for why there is one. */
final class BrowserTabs {

    /** A move through the app's router takes a moment; one that never comes was refused. */
    private static final int ARRIVE_MS = 1000;

    private final MainActivity activity;
    private final Handler later = new Handler(Looper.getMainLooper());
    private final Tabs.PageHistory history = new Tabs.PageHistory();
    private final Library library;
    final Tabs tabs;
    final WebTabs web;
    /** The tab whose place SWARM's page is at. It is not the active one while a website is, and may be closed already. */
    private Tabs.Tab onPage;
    private boolean loaded;
    private boolean loading;

    BrowserTabs(MainActivity activity, Library library) {
        this.activity = activity;
        this.library = library;
        tabs = library.savedTabs();
        web = new WebTabs(activity, this, library);
    }

    private WebView page() {
        return activity.getBridge().getWebView();
    }

    /** Loads the active tab's place as the app starts, or `path` in a tab of its own. */
    void start(String path) {
        Tabs.Tab linked = path == null ? null : tabs.add(path);
        if (linked != null) tabs.active = linked;
        activity.bar.showTabs(tabs.all().size());
        // SWARM starts beneath a website too, so that peers are there.
        onPage = tabs.active.isWeb() ? tabs.all().stream().filter((tab) -> !tab.isWeb()).findFirst().orElseGet(() -> new Tabs.Tab("/")) : tabs.active;
        history.expected = onPage.entry();
        page().loadUrl(Home.origin() + onPage.path());
        if (tabs.active.isWeb()) activate(tabs.active);
    }

    /** What is on screen: a website, or SWARM. */
    WebView view() {
        WebView site = web.view();
        return site == null ? page() : site;
    }

    /** A fresh load began: what the page does next is not the router's. */
    void pageLoads() {
        loaded = true;
        loading = true;
    }

    /** Says where SWARM's page is, unless a website covers it. */
    void showPage(String url) {
        if (web.view() == null) activity.bar.show(url, loading);
    }

    void pageLoaded() {
        loading = false;
    }

    void pageMoved() {
        WebBackForwardList list = page().copyBackForwardList();
        WebHistoryItem item = list.getCurrentItem();
        String path = item == null ? null : Address.pathOf(Uri.parse(item.getUrl()));
        if (path == null) return;
        boolean elsewhere = Tabs.pageMoved(onPage, history, new Tabs.Move(path, list.getCurrentIndex(), list.getSize(), loaded));
        loaded = false;
        if (elsewhere) bring();
        library.visited(path);
        changed();
    }

    void changed() {
        library.saveTabs(tabs);
        activity.bar.showTabs(tabs.all().size());
    }

    /** Opens a page of SWARM or a website in this tab, or in one of its own kind when this is the other. */
    void open(String path) {
        if (!path.startsWith("/")) {
            openWeb(Uri.parse(path));
            return;
        }
        if (tabs.active.isWeb()) {
            if (!tabs.all().contains(onPage)) {
                openTab(path);
                return;
            }
            activate(onPage);
        }
        history.expected = null;
        activity.route(path);
    }

    /** Opens a website: in the tab in use when that is one already, or in one after it. False when it had to go to another browser and none is there. */
    boolean openWeb(Uri url) {
        if (!WebTabs.canProtect() || !Address.opensHere(url)) {
            boolean opened = AppPage.openOutside(activity, url);
            activity.bar.say(opened ? R.string.bar_opened_outside : R.string.bar_nothing_opens);
            return opened;
        }
        String secure = Address.secure(url).toString();
        if (tabs.active.isWeb()) {
            web.load(secure);
            return true;
        }
        Tabs.Tab tab = addFrom(tabs.active, secure);
        if (tab != null) activate(tab);
        return true;
    }

    /** A tab after the one it came from, not shown yet. Null when there are too many. */
    Tabs.Tab addFrom(Tabs.Tab from, String path) {
        Tabs.Tab tab = tabs.add(path);
        if (tab == null) activity.bar.say(R.string.tabs_full);
        else tab.from = from;
        return tab;
    }

    /** Brings the place of SWARM's tab on screen. */
    private void bring() {
        Tabs.Entry entry = onPage.entry();
        later.removeCallbacksAndMessages(null);
        if (history.expected == entry) return;
        if (history.expected != null && !loading) {
            // The router is on its way to another tab's place. pageMoved comes back here once it arrives.
            later.postDelayed(() -> {
                history.expected = null;
                bring();
            }, ARRIVE_MS);
            return;
        }
        if (history.expected == null && history.entry() == entry) return;
        int step = history.expected == null ? history.stepTo(entry) : -1;
        history.expected = entry;
        if (step < 0) {
            activity.route(entry.path);
            return;
        }
        // WebView.goBackOrForward was seen to do nothing here. The page can step by itself, since the step is in its own document.
        page().evaluateJavascript("history.go(" + (step - history.at()) + ")", null);
        later.postDelayed(() -> {
            if (history.expected == entry && !loading) activity.route(entry.path);
        }, ARRIVE_MS);
    }

    /** Back or Forward in this tab. False when there is nothing that way. */
    boolean step(int by) {
        if (tabs.active.isWeb()) {
            if (web.step(by)) return true;
            // Back from a website's first page is where the member came from.
            if (by > 0 || !tabs.all().contains(tabs.active.from)) return false;
            close(tabs.active);
            return true;
        }
        if (!tabs.active.step(by)) return false;
        bring();
        changed();
        return true;
    }

    void show(Tabs.Tab tab) {
        if (tab != tabs.active) activate(tab);
    }

    private void activate(Tabs.Tab tab) {
        tabs.active = tab;
        if (tab.isWeb()) {
            web.show(tab);
        } else {
            web.hide();
            onPage = tab;
            activity.bar.show(page().getUrl(), loading);
            bring();
        }
        changed();
    }

    void openTab(String path) {
        Tabs.Tab tab = tabs.add(path);
        if (tab == null) activity.bar.say(R.string.tabs_full);
        else activate(tab);
    }

    /** The slim page with a search, the newest pages and a way to begin one. */
    void newTab() {
        openTab(Address.NEW_TAB);
    }

    void reopen() {
        Tabs.Tab tab = tabs.reopen();
        if (tab != null) activate(tab);
    }

    /** Closing the last tab leaves an empty one. */
    void close(Tabs.Tab tab) {
        Tabs.Tab next = tabs.neighbour(tab);
        if (next == null) next = tabs.add(Address.NEW_TAB);
        tabs.remove(tab);
        if (tab == tabs.active) activate(next);
        else changed();
        web.drop(tab);
    }

    void end() {
        web.end();
        later.removeCallbacksAndMessages(null);
    }
}
