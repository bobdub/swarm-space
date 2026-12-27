package network.swarmspace.browser;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** The same cases as desktop/test/tabs.test.cjs. */
public class TabsTest {

    /** A page with a history as Chromium keeps it, and tabs that share it. */
    private static final class Page {

        final Tabs tabs = new Tabs();
        final Tabs.PageHistory history = new Tabs.PageHistory();
        private final List<String> list = new ArrayList<>();
        private int at = -1;
        /** Whether the page stepped in its own history to get to a tab's place. */
        boolean stepped;

        Page(String... paths) {
            for (String path : paths) tabs.add(path);
            history.expected = tabs.active.entry();
            push(tabs.active.path(), true);
        }

        String path() {
            return list.get(at);
        }

        private void moved(boolean loaded) {
            if (Tabs.pageMoved(tabs.active, history, new Tabs.Move(path(), at, list.size(), loaded))) bring();
        }

        void push(String path) {
            push(path, false);
        }

        void push(String path, boolean loaded) {
            list.subList(at + 1, list.size()).clear();
            list.add(path);
            if (list.size() > Tabs.PAGE_ENTRIES) list.remove(0);
            at = list.size() - 1;
            moved(loaded);
        }

        void replace(String path) {
            list.set(at, path);
            moved(false);
        }

        void go(int index) {
            at = index;
            moved(false);
        }

        void bring() {
            Tabs.Entry entry = tabs.active.entry();
            if (history.entry() == entry) return;
            int step = history.stepTo(entry);
            history.expected = entry;
            stepped = step >= 0;
            if (stepped) go(step);
            else push(entry.path);
        }

        void show(Tabs.Tab tab) {
            tabs.active = tab;
            bring();
        }

        void step(int by) {
            if (tabs.active.step(by)) bring();
        }

        List<String> places() {
            return tabs.active.entries.stream().map((entry) -> entry.path).toList();
        }
    }

    @Test
    public void aClosedTabLeavesForTheOneItCameFrom() {
        Tabs tabs = new Tabs();
        Tabs.Tab first = tabs.add("/");
        Tabs.Tab last = tabs.add("/wallet");
        Tabs.Tab site = tabs.add("https://example.com/");
        site.from = first;
        assertSame(first, tabs.neighbour(site));
        tabs.remove(first);
        assertSame(last, tabs.neighbour(site));
        assertTrue(site.isWeb());
        assertFalse(last.isWeb());
    }

    @Test
    public void eachTabHasItsOwnBackAndForward() {
        Page page = new Page("/");
        Tabs.Tab first = page.tabs.active;
        page.push("/wallet");
        Tabs.Tab second = page.tabs.add("/new-tab");
        page.show(second);
        page.push("/sites/garden");
        assertTrue(second.canGoBack());
        page.show(first);
        assertEquals("/wallet", page.path());
        assertTrue("the page steps back itself, so it is as it was left", page.stepped);
        page.step(-1);
        assertEquals("/", page.path());
        assertFalse(first.canGoBack());
        page.step(1);
        assertEquals("/wallet", page.path());
        page.push("/explore");
        page.show(second);
        assertEquals("/sites/garden", page.path());
        assertFalse("that step is gone, so the router opens it", page.stepped);
        page.step(-1);
        assertEquals("/new-tab", page.path());
        assertEquals(List.of("/new-tab", "/sites/garden"), page.places());
    }

    @Test
    public void aPagesOwnBackNeverLeavesItsTab() {
        Page page = new Page("/");
        Tabs.Tab first = page.tabs.active;
        Tabs.Tab second = page.tabs.add("/download");
        page.show(second);
        page.push("/terms");
        page.show(first);
        page.show(second);
        assertEquals("/terms", page.path());
        page.go(0);
        assertSame(second, page.tabs.active);
        assertEquals("/download", page.path());
        page.go(0);
        assertEquals("with nothing behind it, the tab itself is there", List.of("/", "/terms"), page.places());
    }

    @Test
    public void anAddressAnotherTabWasAtIsStillANewPlace() {
        Page page = new Page("/");
        Tabs.Tab first = page.tabs.active;
        page.show(page.tabs.add("/explore"));
        page.show(first);
        page.push("/explore");
        assertEquals(List.of("/", "/explore"), page.places());
        page.step(-1);
        assertEquals("/", page.path());
    }

    @Test
    public void aRedirectASecondPressAndAFullHistoryKeepATabTrue() {
        Page page = new Page("/");
        Tabs.Tab first = page.tabs.active;
        page.push("/downloads");
        page.replace("/download");
        assertEquals(List.of("/", "/download"), page.places());
        // The member goes back to the first tab before the router reached the second.
        Tabs.Tab second = page.tabs.add("/wallet");
        page.history.expected = second.entry();
        page.tabs.active = first;
        page.push("/wallet");
        assertEquals("/download", page.path());
        assertEquals(List.of("/", "/download"), page.places());
        assertEquals("/wallet", second.path());
        for (int i = 0; i < 2 * Tabs.PAGE_ENTRIES; i++) page.push("/posts/" + i);
        page.step(-1);
        assertEquals("/posts/" + (2 * Tabs.PAGE_ENTRIES - 2), page.path());
        assertTrue(page.stepped);
    }

    @Test
    public void aStepIntoAPageLoadedSeparatelyGoesThroughTheRouter() {
        Page page = new Page("/");
        page.push("/wallet", true);
        page.step(-1);
        assertEquals("/", page.path());
        assertFalse(page.stepped);
    }

    @Test
    public void closingGoesToTheNeighbourAndAClosedTabComesBack() {
        Tabs tabs = new Tabs();
        Tabs.Tab a = tabs.add("/a");
        Tabs.Tab b = tabs.add("/b");
        Tabs.Tab c = tabs.add("/c");
        assertEquals("a new tab opens beside the one in use", List.of(a, c, b), tabs.all());
        assertSame(b, tabs.neighbour(c));
        assertSame(c, tabs.neighbour(b));
        c.add(new Tabs.Entry("/c/2"));
        tabs.remove(c);
        Tabs.Tab back = tabs.reopen();
        assertEquals("/c/2", back.path());
        assertTrue(back.canGoBack());
        assertNull(tabs.reopen());
        while (tabs.add("/x") != null);
        assertEquals(Tabs.MAX_TABS, tabs.all().size());
    }
}
