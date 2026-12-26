package network.swarmspace.browser;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.text.format.DateUtils;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.BaseAdapter;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.util.ArrayList;
import java.util.List;

/** The drawer with the member's tabs, bookmarks and history. Its buttons are at the end where the bar is. */
final class LibraryDrawer {

    private static final String TABS = "tabs";
    private static final int MAX_WIDTH_DP = 380;

    /** One line: what it says, and what a tap and its cross do. */
    private record Line(String title, String detail, boolean active, int crossLabel, Runnable open, Runnable remove) {}

    private final MainActivity activity;
    private final BrowserTabs tabs;
    private final Library library;
    private final Dialog dialog;
    private final Lines lines = new Lines();
    private final ListView list;
    private String shown = TABS;

    LibraryDrawer(MainActivity activity, BrowserTabs tabs, Library library, boolean atBottom) {
        this.activity = activity;
        this.tabs = tabs;
        this.library = library;
        dialog = new Dialog(activity, R.style.Drawer);
        dialog.setContentView(R.layout.library_drawer);
        LinearLayout drawer = dialog.findViewById(R.id.drawer);
        if (atBottom) {
            View header = dialog.findViewById(R.id.drawer_header);
            drawer.removeView(header);
            drawer.addView(header);
        }
        ViewCompat.setOnApplyWindowInsetsListener(drawer, (view, insets) -> {
            Insets used = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(0, used.top, used.right, used.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        list = dialog.findViewById(R.id.drawer_list);
        list.setAdapter(lines);
        list.setEmptyView(dialog.findViewById(R.id.drawer_empty));
        list.setOnItemClickListener((parent, view, position, id) -> lines.all.get(position).open.run());
        dialog.findViewById(R.id.drawer_tabs).setOnClickListener((button) -> show(TABS));
        dialog.findViewById(R.id.drawer_bookmarks).setOnClickListener((button) -> show(Library.BOOKMARKS));
        dialog.findViewById(R.id.drawer_history).setOnClickListener((button) -> show(Library.HISTORY));
        dialog.findViewById(R.id.drawer_action).setOnClickListener((button) -> act());

        Window window = dialog.getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setGravity(Gravity.END);
        int width = Math.min((int) (MAX_WIDTH_DP * activity.getResources().getDisplayMetrics().density), activity.getWindow().getDecorView().getWidth() * 9 / 10);
        window.setLayout(width, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    void open() {
        show(TABS);
        dialog.show();
    }

    void close() {
        dialog.dismiss();
    }

    private void leaveWith(Runnable action) {
        close();
        action.run();
    }

    private void show(String name) {
        shown = name;
        refresh();
        for (Tabs.Tab tab : tabs.tabs.all()) if (name.equals(TABS) && tab == tabs.tabs.active) list.setSelection(tabs.tabs.all().indexOf(tab));
    }

    private void refresh() {
        List<Line> now = new ArrayList<>();
        if (shown.equals(TABS)) {
            for (Tabs.Tab tab : tabs.tabs.all()) {
                now.add(new Line(Address.title(tab.path()), Address.show(Address.APP_ORIGIN + tab.path()), tab == tabs.tabs.active, R.string.drawer_close_tab,
                    () -> leaveWith(() -> tabs.show(tab)), () -> {
                        tabs.close(tab);
                        refresh();
                    }));
            }
        } else {
            String name = shown;
            for (Library.Row row : library.rows(name)) {
                String detail = row.at() == 0 ? Address.show(Address.APP_ORIGIN + row.path()) : DateUtils.formatDateTime(activity, row.at(), DateUtils.FORMAT_SHOW_DATE | DateUtils.FORMAT_SHOW_TIME | DateUtils.FORMAT_ABBREV_ALL);
                now.add(new Line(Address.title(row.path()), detail, false, R.string.drawer_remove, () -> leaveWith(() -> tabs.open(row.path())), () -> {
                    library.forget(name, row.path());
                    refresh();
                }));
            }
        }
        lines.show(now);

        choose(R.id.drawer_tabs, TABS);
        choose(R.id.drawer_bookmarks, Library.BOOKMARKS);
        choose(R.id.drawer_history, Library.HISTORY);
        this.<TextView>find(R.id.drawer_empty).setText(shown.equals(Library.HISTORY) ? R.string.drawer_no_history : R.string.drawer_no_bookmarks);
        TextView action = find(R.id.drawer_action);
        String here = tabs.tabs.active.path();
        action.setText(shown.equals(TABS) ? R.string.bar_new_tab : shown.equals(Library.HISTORY) ? R.string.drawer_clear_history
            : library.isBookmarked(here) ? R.string.drawer_unmark : R.string.drawer_mark);
        action.setVisibility(shown.equals(Library.HISTORY) && now.isEmpty() || shown.equals(Library.BOOKMARKS) && Address.keepable(here) == null ? View.GONE : View.VISIBLE);
    }

    private void act() {
        if (shown.equals(TABS)) {
            leaveWith(tabs::newTab);
            return;
        }
        if (shown.equals(Library.HISTORY)) library.clearHistory();
        else library.toggleBookmark(tabs.tabs.active.path());
        refresh();
    }

    private <T extends View> T find(int id) {
        return dialog.findViewById(id);
    }

    private void choose(int id, String name) {
        find(id).setSelected(shown.equals(name));
    }

    private final class Lines extends BaseAdapter {

        private List<Line> all = List.of();

        void show(List<Line> lines) {
            all = lines;
            notifyDataSetChanged();
        }

        @Override
        public int getCount() {
            return all.size();
        }

        @Override
        public Object getItem(int position) {
            return all.get(position);
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public View getView(int position, View old, ViewGroup parent) {
            View view = old != null ? old : LayoutInflater.from(activity).inflate(R.layout.library_row, parent, false);
            Line line = all.get(position);
            view.setActivated(line.active);
            view.<TextView>findViewById(R.id.row_title).setText(line.title);
            view.<TextView>findViewById(R.id.row_detail).setText(line.detail);
            ImageButton cross = view.findViewById(R.id.row_remove);
            cross.setContentDescription(activity.getString(line.crossLabel, line.title));
            cross.setOnClickListener((button) -> line.remove.run());
            return view;
        }
    }
}
