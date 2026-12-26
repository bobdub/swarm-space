package network.swarmspace.browser;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebBackForwardList;
import android.webkit.WebHistoryItem;
import android.webkit.WebView;
import androidx.appcompat.app.AlertDialog;

/** Moves the one running page between the member's tabs. See Tabs for why there is one. */
final class BrowserTabs {

    /** A move through the app's router takes a moment; one that never comes was refused. */
    private static final int ARRIVE_MS = 1000;

    private final MainActivity activity;
    private final Handler later = new Handler(Looper.getMainLooper());
    private final Tabs.PageHistory history = new Tabs.PageHistory();
    private final Library library;
    final Tabs tabs;
    private boolean loaded;
    private boolean loading;

    BrowserTabs(MainActivity activity, Library library) {
        this.activity = activity;
        this.library = library;
        tabs = library.savedTabs();
    }

    private WebView page() {
        return activity.getBridge().getWebView();
    }

    /** Loads the active tab's place as the app starts, or `path` in a tab of its own. */
    void start(String path) {
        Tabs.Tab linked = path == null ? null : tabs.add(path);
        if (linked != null) tabs.active = linked;
        activity.bar.showTabs(tabs.all().size());
        history.expected = tabs.active.entry();
        page().loadUrl(Address.APP_ORIGIN + tabs.active.path());
    }

    /** A fresh load began: what the page does next is not the router's. */
    void pageLoads() {
        loaded = true;
        loading = true;
    }

    void pageLoaded() {
        loading = false;
    }

    void pageMoved() {
        WebBackForwardList list = page().copyBackForwardList();
        WebHistoryItem item = list.getCurrentItem();
        String path = item == null ? null : Address.pathOf(Uri.parse(item.getUrl()));
        if (path == null) return;
        boolean elsewhere = Tabs.pageMoved(tabs.active, history, new Tabs.Move(path, list.getCurrentIndex(), list.getSize(), loaded));
        loaded = false;
        if (elsewhere) bring();
        library.visited(path);
        changed();
    }

    private void changed() {
        library.saveTabs(tabs);
        activity.bar.showTabs(tabs.all().size());
    }

    /** Opens a page in this tab. */
    void open(String path) {
        history.expected = null;
        activity.route(path);
    }

    /** Brings the active tab's place on screen. */
    private void bring() {
        Tabs.Entry entry = tabs.active.entry();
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
        if (!tabs.active.step(by)) return false;
        bring();
        changed();
        return true;
    }

    /** There is one page, so another tab ends a Roleplay game: only if the member says so. */
    private void leaveRoom(Runnable then) {
        if (!Address.isRoom(tabs.active.path())) {
            then.run();
            return;
        }
        new AlertDialog.Builder(activity)
            .setTitle(R.string.room_question)
            .setMessage(R.string.room_ends)
            .setPositiveButton(R.string.room_leave, (dialog, which) -> then.run())
            .setNegativeButton(R.string.link_stay, null)
            .show();
    }

    void show(Tabs.Tab tab) {
        if (tab == tabs.active) return;
        leaveRoom(() -> activate(tab));
    }

    private void activate(Tabs.Tab tab) {
        if (!tabs.all().contains(tab)) return;
        tabs.active = tab;
        bring();
        changed();
    }

    void openTab(String path) {
        leaveRoom(() -> {
            Tabs.Tab tab = tabs.add(path);
            if (tab == null) activity.bar.say(R.string.tabs_full);
            else activate(tab);
        });
    }

    /** The slim page with a search, the newest pages and a way to begin one. */
    void newTab() {
        openTab(Address.NEW_TAB);
    }

    void reopen() {
        leaveRoom(() -> {
            Tabs.Tab tab = tabs.reopen();
            if (tab != null) activate(tab);
        });
    }

    /** Closing the last tab leaves an empty one. `then` runs once the tab is closed. */
    void close(Tabs.Tab tab, Runnable then) {
        if (tab == tabs.active) leaveRoom(() -> remove(tab, then));
        else remove(tab, then);
    }

    private void remove(Tabs.Tab tab, Runnable then) {
        if (!tabs.all().contains(tab)) return;
        Tabs.Tab next = tabs.neighbour(tab);
        if (next == null) next = tabs.add(Address.NEW_TAB);
        tabs.remove(tab);
        if (tab == tabs.active) activate(next);
        else changed();
        then.run();
    }

    void end() {
        later.removeCallbacksAndMessages(null);
    }
}
