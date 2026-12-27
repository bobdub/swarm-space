package network.swarmspace.browser;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.net.Uri;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.StyleSpan;
import android.view.KeyEvent;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.appcompat.widget.PopupMenu;
import androidx.core.graphics.Insets;
import androidx.core.view.MenuCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

/**
 * The bar around the page: address, + (a new tab), the drawer with tabs,
 * bookmarks and history, Home, Refresh and a menu. What desktop/src/toolbar is to the desktop app, without Back, which every
 * Android phone has already. It is native, so the page can neither read nor change it.
 */
final class BrowserBar {

    private static final String AT_BOTTOM = "at-bottom";

    private final MainActivity activity;
    private final BrowserTabs tabs;
    private final Library library;
    private final SharedPreferences choices;
    private final LinearLayout screen;
    private final View bar;
    private final EditText address;
    private final ImageButton reload;
    private final TextView count;
    private LibraryDrawer drawer;
    private String shown = "";
    private boolean loading;
    private boolean typing;

    /** Puts the bar and what the window shows now on one screen. */
    BrowserBar(MainActivity activity, BrowserTabs tabs, Library library) {
        this.activity = activity;
        this.tabs = tabs;
        this.library = library;
        choices = activity.getSharedPreferences("bar", Context.MODE_PRIVATE);
        ViewGroup window = activity.findViewById(android.R.id.content);
        View page = window.getChildAt(0);
        window.removeView(page);
        activity.setContentView(R.layout.browser_screen);
        screen = activity.findViewById(R.id.browser_screen);
        // Websites are laid over SWARM's page here.
        FrameLayout pages = new FrameLayout(activity);
        pages.addView(page, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        screen.addView(pages, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        bar = activity.findViewById(R.id.bar);
        address = activity.findViewById(R.id.bar_address);
        reload = activity.findViewById(R.id.bar_reload);
        count = activity.findViewById(R.id.bar_tabs);
        place();
        showTabs(tabs.tabs.all().size());

        activity.findViewById(R.id.bar_new_tab).setOnClickListener((button) -> {
            leave();
            tabs.newTab();
        });
        count.setOnClickListener((button) -> {
            leave();
            close();
            drawer = new LibraryDrawer(activity, tabs, library, isAtBottom());
            drawer.open();
        });
        activity.findViewById(R.id.bar_home).setOnClickListener((button) -> open("/"));
        reload.setOnClickListener((button) -> {
            if (loading) page().stopLoading();
            else page().reload();
        });
        activity.findViewById(R.id.bar_menu).setOnClickListener(this::showMenu);
        activity.findViewById(R.id.bar_update).setOnClickListener((button) -> {
            leave();
            activity.update.ask();
        });
        address.setOnEditorActionListener((field, action, key) -> {
            // A real keyboard's Enter arrives twice, as it goes down and as it comes up.
            if (key == null || key.getAction() == KeyEvent.ACTION_DOWN) go(address.getText().toString());
            return true;
        });
        address.setOnFocusChangeListener((field, focused) -> {
            if (!focused) address.setText(shown);
            ViewCompat.requestApplyInsets(screen);
        });
        ViewCompat.setOnApplyWindowInsetsListener(screen, (view, insets) -> fit(insets));
    }

    /** Keeps clear of the phone's own bars. The keyboard is already taken off the window (Capacitor's SystemBars). */
    private WindowInsetsCompat fit(WindowInsetsCompat insets) {
        int edges = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
        Insets used = insets.getInsets(edges);
        screen.setPadding(used.left, used.top, used.right, used.bottom);
        boolean keyboard = insets.isVisible(WindowInsetsCompat.Type.ime());
        // Putting the keyboard away gives up on what was being typed here.
        if (typing && !keyboard && address.hasFocus()) leave();
        typing = keyboard;
        // At the bottom it would take the little room left above the keyboard from the page.
        bar.setVisibility(keyboard && isAtBottom() && !address.hasFocus() ? View.GONE : View.VISIBLE);
        return new WindowInsetsCompat.Builder(insets).setInsets(edges, Insets.NONE).build();
    }

    boolean isAtBottom() {
        return choices.getBoolean(AT_BOTTOM, false);
    }

    private void setAtBottom(boolean atBottom) {
        choices.edit().putBoolean(AT_BOTTOM, atBottom).apply();
        place();
    }

    /** Moves only the bar: the page must stay in the window, or it would stop drawing. */
    private void place() {
        screen.removeView(bar);
        screen.addView(bar, isAtBottom() ? 1 : 0);
    }

    private WebView page() {
        return tabs.view();
    }

    void show(String url, boolean loading) {
        showAddress(Address.show(url), loading);
    }

    void showAddress(String text, boolean loading) {
        shown = text;
        // Never replace what is being typed.
        if (!address.hasFocus()) address.setText(shown);
        this.loading = loading;
        reload.setImageResource(loading ? R.drawable.ic_bar_stop : R.drawable.ic_bar_reload);
        reload.setContentDescription(activity.getString(loading ? R.string.bar_stop : R.string.bar_reload));
    }

    /** What the address bar does on Enter. */
    private void go(String typed) {
        Address.Target target = Address.read(typed);
        if (target == null) {
            say(R.string.bar_not_address);
        } else if (target.path() != null) {
            open(target.path());
        } else {
            leave();
            tabs.openWeb(target.external());
        }
    }

    private void open(String path) {
        leave();
        tabs.open(path);
    }

    /** Back to the page, with the keyboard put away. */
    private void leave() {
        if (!address.hasFocus()) return;
        activity.getSystemService(InputMethodManager.class).hideSoftInputFromWindow(address.getWindowToken(), 0);
        page().requestFocus();
    }

    void showTabs(int open) {
        count.setText(String.valueOf(open));
        count.setContentDescription(activity.getResources().getQuantityString(R.plurals.bar_tabs, open, open));
    }

    /** Shows the button for a new version of the app, which is ready to be installed. */
    void showUpdate(String version) {
        View button = activity.findViewById(R.id.bar_update);
        button.setContentDescription(activity.getString(R.string.bar_update, version));
        button.setVisibility(View.VISIBLE);
    }

    /** Closes the drawer, which may not outlive its screen. */
    void close() {
        if (drawer != null) drawer.close();
    }

    /** Runs this after what is going on now, unless the screen is gone by then. */
    void later(Runnable action) {
        screen.post(() -> {
            if (!activity.isDestroyed()) action.run();
        });
    }

    void say(int message) {
        Toast.makeText(activity, message, Toast.LENGTH_SHORT).show();
    }

    private void showMenu(View button) {
        PopupMenu popup = new PopupMenu(activity, button);
        popup.inflate(R.menu.browser);
        Menu menu = popup.getMenu();
        MenuCompat.setGroupDividerEnabled(menu, true);
        menu.findItem(R.id.menu_forward).setEnabled(tabs.tabs.active.isWeb() ? tabs.web.canGoForward() : tabs.tabs.active.canGoForward());
        menu.findItem(R.id.menu_outside).setVisible(Address.isWeb(tabs.tabs.active.path()));
        String here = tabs.tabs.active.path();
        menu.findItem(R.id.menu_bookmark).setEnabled(Address.keepable(here) != null).setChecked(library.isBookmarked(here));
        menu.findItem(R.id.menu_reopen).setEnabled(tabs.tabs.canReopen());
        menu.findItem(R.id.menu_bar_at_bottom).setChecked(isAtBottom());
        String newest = activity.update.version();
        if (newest != null) menu.findItem(R.id.menu_newest).setTitle(standOut(activity.getString(R.string.menu_newest_ready, newest)));
        menu.findItem(R.id.menu_version).setTitle(activity.getString(R.string.menu_version, AppUpdate.versionOf(activity)));
        menu.findItem(R.id.menu_other_copy).setVisible(new Home(activity).hasOtherCopy())
            .setTitle(Home.OWN.equals(Home.origin()) ? R.string.copy_back : R.string.copy_forward);
        popup.setOnMenuItemClickListener(this::choose);
        popup.show();
    }

    /** The words in bold and in the colour of the button for a new version. */
    private CharSequence standOut(String words) {
        SpannableString shown = new SpannableString(words);
        shown.setSpan(new StyleSpan(Typeface.BOLD), 0, words.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        shown.setSpan(new ForegroundColorSpan(activity.getColor(R.color.new_version)), 0, words.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return shown;
    }

    private boolean choose(MenuItem item) {
        int id = item.getItemId();
        if (id == R.id.menu_forward) tabs.step(1);
        else if (id == R.id.menu_bookmark) library.toggleBookmark(tabs.tabs.active.path());
        else if (id == R.id.menu_reopen) tabs.reopen();
        else if (id == R.id.menu_outside) {
            if (!AppPage.openOutside(activity, Uri.parse(tabs.tabs.active.path()))) say(R.string.bar_nothing_opens);
        }
        else if (id == R.id.menu_bar_at_bottom) setAtBottom(!isAtBottom());
        else if (id == R.id.menu_settings) open("/settings");
        else if (id == R.id.menu_terms) open("/terms");
        else if (id == R.id.menu_privacy) open("/privacy");
        else if (id == R.id.menu_whitepaper) open("/whitepaper");
        else if (id == R.id.menu_newest) {
            if (activity.update.version() == null) open("/download");
            else activity.update.ask();
        }
        else if (id == R.id.menu_other_copy) activity.switchCopy();
        return true;
    }
}
