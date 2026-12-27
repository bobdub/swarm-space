package network.swarmspace.browser;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The member's bookmarks, history and open tabs, kept on this phone and never given to a page. As desktop/src/library.cjs. */
final class Library {

    static final String BOOKMARKS = "bookmarks";
    static final String HISTORY = "history";
    private static final String TABS = "tabs";
    private static final String ACTIVE_TAB = "active-tab";
    private static final int MAX_ROWS = 500;

    /** `at` is when it was last visited, or 0 for a bookmark. */
    record Row(String path, long at) {}

    private final SharedPreferences saved;
    private List<Row> bookmarks;
    private List<Row> history;

    Library(Context context) {
        saved = context.getSharedPreferences("library", Context.MODE_PRIVATE);
        bookmarks = read(BOOKMARKS);
        history = read(HISTORY);
    }

    private List<Row> read(String name) {
        List<Row> rows = new ArrayList<>();
        try {
            JSONArray list = new JSONArray(saved.getString(name, "[]"));
            for (int i = 0; i < list.length(); i++) {
                JSONObject row = list.getJSONObject(i);
                String path = row.getString("path");
                if (path.equals(Address.keepable(path))) rows.add(new Row(path, row.optLong("at")));
            }
        } catch (JSONException broken) {
            // What could be read still counts.
        }
        return rows;
    }

    private void write(String name, List<Row> rows) {
        JSONArray list = new JSONArray();
        try {
            for (Row row : rows) list.put(new JSONObject().put("path", row.path).put("at", row.at));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        if (name.equals(BOOKMARKS)) bookmarks = rows;
        else if (name.equals(HISTORY)) history = rows;
        saved.edit().putString(name, list.toString()).apply();
    }

    List<Row> rows(String name) {
        return List.copyOf(name.equals(BOOKMARKS) ? bookmarks : history);
    }

    private static List<Row> without(List<Row> rows, String path) {
        List<Row> left = new ArrayList<>(rows);
        left.removeIf((row) -> row.path.equals(path));
        return left;
    }

    private static List<Row> onTop(List<Row> rows, Row row) {
        List<Row> all = without(rows, row.path);
        all.add(0, row);
        return all.size() > MAX_ROWS ? new ArrayList<>(all.subList(0, MAX_ROWS)) : all;
    }

    /** One row a page, the last visit first. */
    void visited(String path) {
        String page = Address.keepable(path);
        if (page == null || (!history.isEmpty() && history.get(0).path.equals(page))) return;
        write(HISTORY, onTop(history, new Row(page, System.currentTimeMillis())));
    }

    boolean isBookmarked(String path) {
        String page = Address.keepable(path);
        return page != null && bookmarks.stream().anyMatch((row) -> row.path.equals(page));
    }

    /** Adds the page, or removes it when it is there. */
    void toggleBookmark(String path) {
        String page = Address.keepable(path);
        if (page == null) return;
        write(BOOKMARKS, isBookmarked(page) ? without(bookmarks, page) : onTop(bookmarks, new Row(page, 0)));
    }

    void forget(String name, String path) {
        write(name, without(rows(name), path));
    }

    void clearHistory() {
        write(HISTORY, List.of());
    }

    /** Where each tab is, without what was ahead or behind. */
    void saveTabs(Tabs tabs) {
        List<Row> open = new ArrayList<>();
        int active = 0;
        for (Tabs.Tab tab : tabs.all()) {
            String page = Address.keepable(tab.path());
            if (page == null) continue;
            if (tab == tabs.active) active = open.size();
            open.add(new Row(page, 0));
        }
        saved.edit().putInt(ACTIVE_TAB, active).apply();
        write(TABS, open);
    }

    /** The tabs of last time, or one at home. */
    Tabs savedTabs() {
        Tabs tabs = new Tabs();
        for (Row row : read(TABS)) {
            if (Address.isWeb(row.path) && !WebTabs.canProtect()) continue;
            Tabs.Tab tab = tabs.add(row.path);
            if (tab != null) tabs.active = tab;
        }
        if (tabs.active == null) tabs.add("/");
        List<Tabs.Tab> all = tabs.all();
        tabs.active = all.get(Math.max(0, Math.min(saved.getInt(ACTIVE_TAB, 0), all.size() - 1)));
        return tabs;
    }
}
