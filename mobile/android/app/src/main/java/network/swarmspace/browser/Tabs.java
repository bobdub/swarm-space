package network.swarmspace.browser;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

/**
 * Which tabs there are and where each one is. No Android here: BrowserTabs tells
 * what the page did and is told what to show. The same rules as
 * desktop/src/tabs.cjs; change them together, with the same cases in both tests.
 *
 * SWARM can hold its peers and a call in one running page only, so tabs share that
 * page: a tab is a place in SWARM with its own Back and Forward, and going to
 * another tab moves the page there through the app's router. Websites are the
 * exception: each has a page of its own (WebTabs), kept apart from SWARM's.
 */
final class Tabs {

    /** Chromium keeps this many entries in a page's own history. */
    static final int PAGE_ENTRIES = 50;
    static final int MAX_TABS = 60;
    private static final int MAX_ENTRIES = 50;
    private static final int MAX_CLOSED = 10;

    /** One place in a tab. Compared by identity: two tabs can be at the same path. */
    static final class Entry {

        String path;

        Entry(String path) {
            this.path = path;
        }
    }

    static final class Tab {

        final List<Entry> entries = new ArrayList<>();
        int at;
        /** The tab that opened this one, to go back to when it closes. */
        Tab from;

        Tab(String path) {
            entries.add(new Entry(path));
        }

        Entry entry() {
            return entries.get(at);
        }

        String path() {
            return entry().path;
        }

        /** A website, which has a page and a history of its own. Only its present address is kept here. */
        boolean isWeb() {
            return !path().startsWith("/");
        }

        boolean canGoBack() {
            return at > 0;
        }

        boolean canGoForward() {
            return at < entries.size() - 1;
        }

        /** A new place after this one. What was ahead is gone, as in any browser. */
        void add(Entry entry) {
            entries.subList(at + 1, entries.size()).clear();
            entries.add(entry);
            if (entries.size() > MAX_ENTRIES) entries.remove(0);
            at = entries.size() - 1;
        }

        /** False when there is nothing that way. */
        boolean step(int by) {
            if (at + by < 0 || at + by >= entries.size()) return false;
            at += by;
            return true;
        }
    }

    /** What a page did: where its own history is now. `loaded` is a fresh load, not the router. */
    record Move(String path, int index, int length, boolean loaded) {}

    private record Step(Entry entry, int document) {}

    private enum Kind { ADD, REPLACE, STEP }

    /** The history the running page keeps by itself, and which entry of which tab each step of it was. */
    static final class PageHistory {

        private final List<Step> steps = new ArrayList<>();
        private int at = -1;
        private int document;
        /** The entry the page was asked to go to and has not reached yet. */
        Entry expected;

        int at() {
            return at;
        }

        Entry entry() {
            Step step = step(at);
            return step == null ? null : step.entry;
        }

        private Step step(int index) {
            return index < 0 || index >= steps.size() ? null : steps.get(index);
        }

        /**
         * How to get to an entry: a step in the page's own history, which brings back its
         * scroll position and state, or -1 when it has to be opened again. A step into a
         * page that was loaded separately would load it afresh.
         */
        int stepTo(Entry entry) {
            for (int i = 0; i < steps.size(); i++) {
                Step step = steps.get(i);
                if (step != null && step.entry == entry && step.document == document) return i;
            }
            return -1;
        }

        /** Opening the address that was also the next step looks like stepping there, unless it was another tab's. */
        private Kind moved(Move move, Tab tab) {
            int index = move.index;
            Step there = step(index);
            boolean elsewhere = there != null && there.entry != expected && !there.entry.path.equals(move.path);
            boolean full = index == at && index == PAGE_ENTRIES - 1 && !move.loaded && elsewhere;
            if (index == at && !full) return Kind.REPLACE;
            if (!full && there != null && (index < move.length - 1 || there.entry == expected
                || (expected == null && there.entry.path.equals(move.path) && tab.entries.contains(there.entry)))) {
                at = index;
                document = there.document;
                return Kind.STEP;
            }
            if (full) steps.remove(0);
            if (move.loaded) document++;
            while (steps.size() > index) steps.remove(steps.size() - 1);
            while (steps.size() < index) steps.add(null);
            at = index;
            return Kind.ADD;
        }

        /** The page's present step is this entry. */
        private void hold(Entry entry) {
            Step step = new Step(entry, document);
            if (at < steps.size()) steps.set(at, step);
            else steps.add(step);
        }
    }

    private final List<Tab> all = new ArrayList<>();
    private final Deque<Tab> closed = new ArrayDeque<>();
    Tab active;

    List<Tab> all() {
        return List.copyOf(all);
    }

    /** Adds a tab after the active one, without going to it. Null when there are too many. */
    Tab add(String path) {
        return put(new Tab(path));
    }

    private Tab put(Tab tab) {
        if (all.size() >= MAX_TABS) return null;
        all.add(active == null ? all.size() : all.indexOf(active) + 1, tab);
        if (active == null) active = tab;
        return tab;
    }

    /** The tab to go to once this one is closed: the one it came from or its neighbour, or null for the last tab. */
    Tab neighbour(Tab tab) {
        if (tab.from != null && all.contains(tab.from)) return tab.from;
        int index = all.indexOf(tab);
        if (index + 1 < all.size()) return all.get(index + 1);
        return index > 0 ? all.get(index - 1) : null;
    }

    void remove(Tab tab) {
        all.remove(tab);
        closed.addLast(tab);
        if (closed.size() > MAX_CLOSED) closed.removeFirst();
    }

    /** Brings back the tab closed last, without going to it. */
    Tab reopen() {
        return closed.isEmpty() || all.size() >= MAX_TABS ? null : put(closed.removeLast());
    }

    boolean canReopen() {
        return !closed.isEmpty();
    }

    /**
     * The page showing `tab` went somewhere. Returns true when the tab is now at another
     * place, which has to be brought on screen: the member changed tabs again meanwhile,
     * or a page's own Back button reached another tab's place, and the tab has stepped
     * back in its own history instead.
     */
    static boolean pageMoved(Tab tab, PageHistory history, Move move) {
        Entry expected = history.expected;
        Kind kind = history.moved(move, tab);
        history.expected = null;
        if (expected != null) {
            expected.path = move.path;
            history.hold(expected);
            return expected != tab.entry();
        }
        if (kind == Kind.STEP) {
            int index = tab.entries.indexOf(history.entry());
            if (index >= 0) tab.at = index;
            else if (tab.step(-1)) return true;
        }
        if (kind == Kind.ADD) tab.add(new Entry(move.path));
        tab.entry().path = move.path;
        history.hold(tab.entry());
        return false;
    }
}
