package network.swarmspace.browser;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.webkit.WebBackForwardList;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import androidx.test.runner.lifecycle.ActivityLifecycleCallback;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.Configurator;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.Callable;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.FutureTask;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.Timeout;
import org.junit.runner.RunWith;

/**
 * Runs the real app on a phone, on the copy of the site inside it, so the live
 * site's state doesn't matter. SWARM's pages never stop drawing, so nothing here
 * may wait for the app to be idle, as ActivityScenario and Espresso do.
 */
@RunWith(AndroidJUnit4.class)
public class AppTest {

    private static final long WAIT_MS = 60_000;

    /** Says where a test is stuck instead of waiting for ever. */
    @Rule(order = 0)
    public Timeout limit = Timeout.seconds(180);

    @Rule(order = 1)
    public GrantPermissionRule permissions = GrantPermissionRule.grant(android.Manifest.permission.CAMERA, android.Manifest.permission.RECORD_AUDIO);

    private final UiDevice phone = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
    private final Instrumentation test = InstrumentationRegistry.getInstrumentation();
    private volatile MainActivity app;
    private final ActivityLifecycleCallback follow = (activity, stage) -> {
        if (!(activity instanceof MainActivity)) return;
        if (stage == Stage.CREATED) app = (MainActivity) activity;
        else if (stage == Stage.DESTROYED && app == activity) app = null;
    };

    @Before
    public void open() {
        Configurator.getInstance().setWaitForIdleTimeout(0);
        ActivityLifecycleMonitorRegistry.getInstance().addLifecycleCallback(follow);
        // Every test begins with one tab, at home.
        test.getTargetContext().getSharedPreferences("library", Context.MODE_PRIVATE).edit().clear().commit();
        start();
    }

    private void start() {
        Intent start = new Intent(test.getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        test.getTargetContext().startActivity(start);
        // It starts twice when the account has to move first.
        waitFor("the app opens", () -> app != null && app.bar != null && app.getBridge() != null);
    }

    private void stop() {
        MainActivity open = app;
        if (open == null) return;
        new Handler(Looper.getMainLooper()).post(open::finishAndRemoveTask);
        waitFor("the app closes", () -> app == null);
    }

    @After
    public void close() throws Exception {
        shell("svc wifi enable");
        shell("svc data enable");
        stop();
        ActivityLifecycleMonitorRegistry.getInstance().removeLifecycleCallback(follow);
    }

    private interface Check {
        boolean holds() throws Exception;
    }

    private static void waitFor(String what, Check check) {
        long end = SystemClock.uptimeMillis() + WAIT_MS;
        try {
            while (!check.holds()) {
                if (SystemClock.uptimeMillis() > end) throw new AssertionError("Never happened: " + what);
                SystemClock.sleep(200);
            }
        } catch (RuntimeException error) {
            throw error;
        } catch (Exception error) {
            throw new AssertionError(what, error);
        }
    }

    /** Runs something on the app's main thread. */
    private static <T> T onMain(Callable<T> action) throws Exception {
        FutureTask<T> task = new FutureTask<>(action);
        new Handler(Looper.getMainLooper()).post(task);
        return task.get(20, TimeUnit.SECONDS);
    }

    /** Answers in place of the other apps this one opens, and notes what it asked them. */
    private Instrumentation.ActivityMonitor answerFor(String action, Intent answer, List<Intent> asked) {
        Instrumentation.ActivityMonitor monitor = new Instrumentation.ActivityMonitor() {
            @Override
            public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                if (!action.equals(intent.getAction())) return null;
                asked.add(intent);
                return new Instrumentation.ActivityResult(Activity.RESULT_OK, answer);
            }
        };
        test.addMonitor(monitor);
        return monitor;
    }

    /** The app has drawn a page. A dialog that is open, such as the Brain's choice of a form, lies beside #root. */
    private static final String DRAWN = "document.getElementById('root')?.firstElementChild && document.body.innerText.trim().length > 40";

    private void untilOpen() throws Exception {
        until(DRAWN);
    }

    private static void shell(String command) throws IOException {
        ParcelFileDescriptor out = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
        OfflineCopy.readAll(new ParcelFileDescriptor.AutoCloseInputStream(out));
    }

    private void picture(String name) throws IOException {
        shell("screencap -p /sdcard/Download/swarm-" + name + ".png");
    }

    /** What the script gives in the app's page, as JSON. */
    private Object js(String script) throws Exception {
        BlockingQueue<String> answer = new LinkedBlockingQueue<>();
        onMain(() -> {
            app.getBridge().getWebView().evaluateJavascript(script, answer::add);
            return null;
        });
        String json = answer.poll(20, TimeUnit.SECONDS);
        assertNotNull("the page answers: " + script, json);
        return new JSONTokener(json).nextValue();
    }

    /** Where every tab is and what the page's own history holds, with the present ones marked. */
    private String tabs() throws Exception {
        return onMain(() -> {
            StringBuilder all = new StringBuilder();
            for (Tabs.Tab tab : app.tabs.tabs.all()) all.append(tab == app.tabs.tabs.active ? "* " : "  ").append(tab.path()).append('\n');
            WebBackForwardList list = app.getBridge().getWebView().copyBackForwardList();
            for (int i = 0; i < list.getSize(); i++) all.append(i == list.getCurrentIndex() ? "> " : "- ").append(list.getItemAtIndex(i).getUrl()).append('\n');
            return all.toString();
        });
    }

    private void until(String condition) throws Exception {
        long end = SystemClock.uptimeMillis() + WAIT_MS;
        while (!Boolean.TRUE.equals(js("!!(" + condition + ")"))) {
            if (SystemClock.uptimeMillis() > end) {
                picture("failed");
                throw new AssertionError("Never true: " + condition + "\n" + tabs() + js("location.href + '\\n' + JSON.stringify(window.outcome) + '\\n' + document.body?.innerText.slice(0, 300)"));
            }
            SystemClock.sleep(300);
        }
    }

    /** Runs a script that may wait, and gives what it returns. */
    private Object run(String body) throws Exception {
        js("window.outcome = undefined; (async () => {" + body + "})().then((value) => { window.outcome = { value } }, (error) => { window.outcome = { error: String(error) } }); 0");
        until("window.outcome");
        JSONObject outcome = (JSONObject) js("window.outcome");
        assertFalse(outcome.toString(), outcome.has("error"));
        return outcome.opt("value");
    }

    @Test
    public void opensWithoutAnyNetwork() throws Exception {
        stop();
        shell("svc wifi disable");
        shell("svc data disable");
        SystemClock.sleep(3000);
        start();
        until("location.origin === '" + Home.origin() + "' && " + DRAWN);
        picture("offline");
    }

    @Test
    public void comesFromThePhoneAlone() throws Exception {
        untilOpen();
        // The site has these too, but only the phone's own copy answers this way.
        assertEquals("no-store nosniff", run("const { headers } = await fetch('/'); return headers.get('cache-control') + ' ' + headers.get('x-content-type-options')"));
        assertEquals(false, js("!!document.getElementById('lovable-badge')"));
        assertEquals(404, run("return (await fetch('/assets/none.js')).status"));
        assertEquals(405, run("return (await fetch('/brain', { method: 'POST', body: 'x' })).status"));
        // Frames and workers are answered as well.
        assertEquals("loaded", run(
            """
            return new Promise((done) => {
              addEventListener('message', ({ data }) => data?.message?.loaded && done('loaded'));
              const frame = document.createElement('iframe');
              frame.sandbox = 'allow-scripts';
              frame.src = '/rules-frame.html';
              document.body.append(frame);
            });
            """
        ));
        assertEquals(true, run(
            """
            const code = "fetch(self.location.origin + '/version.json').then((r) => r.json()).then((v) => postMessage(v.release > 0), (e) => postMessage(String(e)))";
            return new Promise((done) => {
              window.worker = new Worker(URL.createObjectURL(new Blob([code])));
              window.worker.onmessage = ({ data }) => done(data);
            });
            """
        ));
    }

    @Test
    public void movesAnAccountToItsOwnAddress() throws Exception {
        untilOpen();
        assertEquals(Home.OWN, js("location.origin"));
        SharedPreferences notes = test.getTargetContext().getSharedPreferences("address", Context.MODE_PRIVATE);
        try {
            // As an earlier version left the phone: an account at the hosted address, and nothing here.
            js("localStorage.clear(); 0");
            stop();
            notes.edit().clear().putBoolean("own", false).commit();
            start();
            untilOpen();
            assertEquals(Home.HOSTED, js("location.origin"));
            run(DATABASE + """
                open.onupgradeneeded = () => open.result.createObjectStore('keys');
                const db = await reply(open);
                const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
                const t = db.transaction('keys', 'readwrite');
                t.objectStore('keys').put(pair, 'host');
                for (let i = 0; i < 100; i++) t.objectStore('keys').put({ bytes: new Uint8Array(50000).fill(i), blob: new Blob(['b' + i]) }, i);
                await new Promise((done) => { t.oncomplete = done; });
                db.close();
                localStorage.setItem('phone-test', 'alice');
                """);
            stop();

            notes.edit().clear().commit();
            start();
            untilOpen();
            assertEquals(Home.OWN, js("location.origin"));
            assertEquals("alice 101 7 b7 true", run(LOOK));
            assertEquals(true, notes.getBoolean("copied", false));

            // Back and forth: both copies are still there.
            onMain(() -> { new Home(app).switchCopy(); app.recreate(); return null; });
            waitFor("the app starts again", () -> app != null && app.getBridge() != null && Home.HOSTED.equals(js("location.origin")));
            assertEquals("alice 101 7 b7 true", run(LOOK));
            onMain(() -> { new Home(app).switchCopy(); app.recreate(); return null; });
            waitFor("the app starts again", () -> app != null && app.getBridge() != null && Home.OWN.equals(js("location.origin")));
            untilOpen();

            // Deleting the account here deletes the other copy too.
            js("localStorage.clear(); localStorage.setItem('swarm-browser:wiped', 'x'); location.reload(); 0");
            waitFor("the other copy is gone", () -> !notes.getBoolean("copied", true));
            stop();
            notes.edit().putBoolean("own", false).commit();
            start();
            untilOpen();
            assertEquals(false, run("return (await indexedDB.databases()).some(({ name }) => name === 'phone-test')"));
            assertEquals(JSONObject.NULL, js("localStorage.getItem('phone-test')"));
        } finally {
            stop();
            notes.edit().clear().putBoolean("own", true).commit();
        }
    }

    private static final String DATABASE = """
        const reply = (r) => new Promise((done, fail) => { r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
        const open = indexedDB.open('phone-test', 3);
        """;
    private static final String LOOK = DATABASE + """
        const db = await reply(open);
        const keys = db.transaction('keys').objectStore('keys');
        const [pair, seven, count] = await Promise.all([reply(keys.get('host')), reply(keys.get(7)), reply(keys.count())]);
        db.close();
        const data = new Uint8Array(5);
        const how = { name: 'ECDSA', hash: 'SHA-256' };
        const signs = await crypto.subtle.verify(how, pair.publicKey, await crypto.subtle.sign(how, pair.privateKey, data), data);
        return `${localStorage.getItem('phone-test')} ${count} ${seven.bytes[49999]} ${await seven.blob.text()} ${signs}`;
        """;

    @Test
    public void callsWithCameraAndMicrophone() throws Exception {
        untilOpen();
        Object tracks = run(
            """
            const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
            const [here, there] = [new RTCPeerConnection(), new RTCPeerConnection()];
            here.onicecandidate = (event) => event.candidate && there.addIceCandidate(event.candidate);
            there.onicecandidate = (event) => event.candidate && here.addIceCandidate(event.candidate);
            const video = document.createElement('video');
            video.muted = true;
            const heard = [];
            there.ontrack = (event) => { heard.push(event.track.kind); video.srcObject = event.streams[0]; video.play(); };
            for (const track of media.getTracks()) here.addTrack(track, media);
            await here.setLocalDescription();
            await there.setRemoteDescription(here.localDescription);
            await there.setLocalDescription();
            await here.setRemoteDescription(there.localDescription);
            await new Promise((resolve) => { video.onplaying = resolve; });
            media.getTracks().forEach((track) => track.stop());
            return `${here.connectionState} ${heard.sort()} ${video.videoWidth > 0}`;
            """
        );
        assertEquals("connected audio,video true", tracks);
    }

    @Test
    public void savesFilesThePageMakes() throws Exception {
        untilOpen();
        File saved = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir(), "saved.bin");
        saved.delete();
        List<Intent> asked = new CopyOnWriteArrayList<>();
        Instrumentation.ActivityMonitor files = answerFor(Intent.ACTION_CREATE_DOCUMENT, new Intent().setData(Uri.fromFile(saved)), asked);
        try {
            // As the app's own backup does: a link never put on the page, dropped straight after.
            js("""
                (() => {
                  const link = document.createElement('a');
                  link.href = URL.createObjectURL(new Blob([Uint8Array.from({ length: 2000003 }, (_, i) => i * 7)]));
                  link.download = 'backup.bin';
                  link.click();
                  URL.revokeObjectURL(link.href);
                })()
                """);
            waitFor("the file is written", () -> saved.length() >= 2000003);
        } finally {
            test.removeMonitor(files);
        }
        assertEquals("backup.bin", asked.get(0).getStringExtra(Intent.EXTRA_TITLE));
        byte[] expected = new byte[2000003];
        for (int i = 0; i < expected.length; i++) expected[i] = (byte) (i * 7);
        assertArrayEquals(expected, OfflineCopy.readAll(new FileInputStream(saved)));
    }

    @Test
    public void onlySwarmLinksOpenInside() throws Exception {
        untilOpen();
        js("window.mark = 'same page'; 0");
        test.getTargetContext().startActivity(new Intent(test.getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Look: https://swarm-space.lovable.app/download"));
        until("location.pathname === '/download'");
        assertEquals("moved without a fresh load", "same page", js("window.mark"));
        picture("download");

        // The phone finds the app by the kind of link alone.
        test.getTargetContext().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("swarm://home/connect#peer-friend"))
            .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(test.getTargetContext().getPackageName()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        until("location.pathname + location.hash === '/connect#peer-friend'");
        assertEquals("moved without a fresh load", "same page", js("window.mark"));
        test.getTargetContext().startActivity(new Intent(test.getTargetContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .setAction(Intent.ACTION_VIEW).setData(Uri.parse("https://swarm-space.lovable.app/download")));
        until("location.pathname === '/download'");

        js("location.href = 'https://example.com/'; 0");
        waitFor("a website has a tab of its own", () -> "https://example.com/".equals(app.tabs.tabs.active.path()));
        assertEquals("/download", js("location.pathname"));

        // What starts another app, such as a wallet, still does.
        List<Intent> asked = new CopyOnWriteArrayList<>();
        Instrumentation.ActivityMonitor browser = answerFor(Intent.ACTION_VIEW, null, asked);
        try {
            js("location.href = 'https://metamask.app.link/x'; 0");
            waitFor("the other app is asked", () -> !asked.isEmpty());
        } finally {
            test.removeMonitor(browser);
        }
        assertEquals(Uri.parse("https://metamask.app.link/x"), asked.get(0).getData());
        assertEquals("same page", js("window.mark"));
    }

    /** What the script gives in the website on screen, as JSON. */
    private String inSite(String script) throws Exception {
        BlockingQueue<String> answer = new LinkedBlockingQueue<>();
        onMain(() -> {
            app.tabs.web.view().evaluateJavascript(script, answer::add);
            return null;
        });
        String json = answer.poll(20, TimeUnit.SECONDS);
        assertNotNull("the website answers: " + script, json);
        return json;
    }

    /** Puts a page in place of the website on screen, under its address, so that no network is needed. */
    private void siteSays(String address, String html) throws Exception {
        // A name of its own, so that the page before it is never taken for this one.
        String title = "ours " + SystemClock.uptimeMillis();
        onMain(() -> {
            app.tabs.web.view().stopLoading();
            app.tabs.web.view().loadDataWithBaseURL(address, "<!doctype html><meta name='viewport' content='width=device-width'><title>" + title + "</title>" + html, "text/html", "utf-8", address);
            return null;
        });
        waitFor("the website is there", () -> ("\"" + title + "\"").equals(inSite("document.title")));
    }

    @Test
    public void aWebsiteOpensInATabKeptApartFromTheAccount() throws Exception {
        assertTrue("this web view can keep websites apart", WebTabs.canProtect());
        untilOpen();
        js("window.mark = 'same page'; document.cookie = 'account=secret; secure'; localStorage.setItem('phone-test', 'secret'); 0");
        enter("example.com/a");
        waitFor("it has a tab of its own", () -> "https://example.com/a".equals(app.tabs.tabs.active.path()));
        siteSays("https://example.com/a", "<h1>A website</h1><script>document.cookie = 'theirs=1; secure'</script>");
        waitFor("the bar says where it is", () -> "https://example.com/a".equals(inBar("bar_address").getText()));
        assertEquals("nothing of the app is in reach", "\"undefined undefined undefined\"", inSite("typeof Capacitor + ' ' + typeof androidBridge + ' ' + typeof swarmNearbyPort"));
        assertEquals("web", onMain(() -> androidx.webkit.WebViewCompat.getProfile(app.tabs.web.view()).getName()));
        assertTrue("another process", onMain(() -> app.tabs.web.view().getWebViewRenderProcess() != app.getBridge().getWebView().getWebViewRenderProcess()));
        assertEquals("SWARM's side has no cookie of it", null, android.webkit.CookieManager.getInstance().getCookie("https://example.com/a"));
        // The very address of the account, seen from the web's side, is empty.
        siteSays(Home.origin() + "/", "<h1>Not SWARM</h1>");
        assertEquals("\"null \"", inSite("localStorage.getItem('phone-test') + ' ' + document.cookie"));
        js("localStorage.removeItem('phone-test'); document.cookie = 'account=; max-age=0; secure'; 0");
        assertEquals("SWARM goes on beneath", "same page", js("window.mark"));

        // Home is SWARM's, in the tab it had.
        inBar("bar_home").click();
        until("location.pathname === '/'");
        waitFor("SWARM is on screen", () -> app.tabs.web.view() == null && "swarm://home".equals(inBar("bar_address").getText()));
        assertEquals("2", inBar("bar_tabs").getText());
        assertEquals("same page", js("window.mark"));
    }

    private void siteStartsAFile(String url) throws Exception {
        onMain(() -> {
            app.tabs.web.askToDownload(app.tabs.tabs.active, Uri.parse(url));
            return null;
        });
        assertNotNull("the member is asked", phone.wait(Until.findObject(By.text("Download this file?")), WAIT_MS));
    }

    @Test
    public void linksOfAWebsiteOpenWhereTheyShould() throws Exception {
        untilOpen();
        js("window.mark = 'same page'; 0");
        enter("example.com/a");
        waitFor("the website has a tab", () -> app.tabs.web.view() != null);
        siteSays("https://example.com/a", "<p><a href='https://example.org/b' target='_blank'>Another window</a></p><p><a href='https://swarm-space.lovable.app/download'>To SWARM</a></p><p><a href='https://metamask.app.link/x'>Wallet app</a></p>");

        inSite("location.href = 'https://swarm-space.lovable.app/terms'; 0");
        waitFor("that is turned away", () -> Uri.parse("https://swarm-space.lovable.app/terms").equals(app.tabs.web.turnedAway));
        // What it would have done comes after what is going on now.
        onMain(() -> null);
        assertEquals("a website can't lead into SWARM by itself", "/", js("location.pathname"));
        assertEquals(2, app.tabs.tabs.all().size());

        press("Another window");
        waitFor("it has a tab of its own", () -> app.tabs.tabs.all().size() == 3 && "https://example.org/b".equals(app.tabs.tabs.active.path()));
        phone.pressBack();
        waitFor("Back closes it", () -> app.tabs.tabs.all().size() == 2 && "https://example.com/a".equals(app.tabs.tabs.active.path()));

        List<Intent> asked = new CopyOnWriteArrayList<>();
        Instrumentation.ActivityMonitor others = answerFor(Intent.ACTION_VIEW, null, asked);
        try {
            // A file a website starts by itself, as Android tells it.
            siteStartsAFile("https://example.com/x.zip");
            press("Cancel");
            // It is still closing for a moment, and there is only one at a time.
            waitFor("the question is gone", () -> onMain(() -> app.tabs.web.question == null));
            siteStartsAFile("https://example.com/y.zip");
            press("Download");
            waitFor("only a yes hands a file on", () -> !asked.isEmpty());
            assertEquals(Uri.parse("https://example.com/y.zip"), asked.remove(0).getData());

            press("Wallet app");
            waitFor("the other app is asked", () -> !asked.isEmpty());
        } finally {
            test.removeMonitor(others);
        }
        assertEquals(Uri.parse("https://metamask.app.link/x"), asked.get(0).getData());

        press("To SWARM");
        until("location.pathname === '/download'");
        waitFor("SWARM is on screen", () -> app.tabs.web.view() == null);
        assertEquals("same page", js("window.mark"));

        // The website is there again after a new start, with SWARM beneath.
        inBar("bar_tabs").click();
        press("example.com");
        waitFor("the website is back", () -> app.tabs.web.view() != null);
        stop();
        start();
        waitFor("it still is", () -> "https://example.com/a".equals(app.tabs.tabs.active.path()) && app.tabs.web.view() != null);
        untilOpen();
    }

    /** For looking at only: it needs the internet. */
    @Test
    public void duckDuckGoFromTheNewTab() throws Exception {
        untilOpen();
        inBar("bar_new_tab").click();
        until("location.pathname === '/new-tab' && document.querySelector('a[href^=\"https://duckduckgo.com\"]')");
        js("document.querySelector('a[href^=\"https://duckduckgo.com\"]').click(); 0");
        waitFor("it opens here", () -> app.tabs.tabs.active.path().startsWith("https://duckduckgo.com/") && app.tabs.web.view() != null);
        SystemClock.sleep(8000);
        picture("web");
        phone.pressBack();
        waitFor("Back is the new tab", () -> Address.NEW_TAB.equals(app.tabs.tabs.active.path()));
    }

    /** What the page falls back on when no signaling server on the internet answers (desktop/test/nearby.test.cjs has the rest). */
    @Test
    public void thePageMeetsANearbyDevice() throws Exception {
        untilOpen();
        // Another device, as far as this one can tell: a server and a network side of its own.
        NearbyServer other = new NearbyServer(Home.origin(), (on) -> {}, NearbyNetwork.PORT);
        try {
            int port = other.start();
            assertTrue("the other device listens", port > 0);
            Object met = run(
                """
                const join = (port, id) => new Promise((resolve, reject) => {
                  const socket = new WebSocket(`ws://127.0.0.1:${port}/peerjs?key=peerjs&id=${id}&token=t`);
                  socket.onerror = () => reject(new Error(`${id} was refused`));
                  socket.onmessage = () => resolve(socket);
                });
                const here = await join(window.swarmNearbyPort, 'peer-here');
                const there = await join(%d, 'peer-there');
                const heard = (socket) => new Promise((resolve) => { socket.onmessage = (event) => resolve(JSON.parse(event.data)); });
                const offer = heard(there);
                here.send(JSON.stringify({ type: 'OFFER', dst: 'peer-there', payload: { sdp: 'x' } }));
                const { type, src, payload } = await offer;
                here.close();
                there.close();
                return `${type} ${src} ${payload.sdp}`;
                """.formatted(port)
            );
            assertEquals("OFFER peer-here x", met);
        } finally {
            other.stop();
        }
    }

    /** The same cases as in desktop/test/app.test.cjs. */
    @Test
    public void theAddressBarTellsSitesAppPagesAndTheWebApart() {
        String[][] pages = {
            { " Garden ", "/sites/garden" }, { "swarm://garden~ab12", "/sites/garden~ab12" }, { "swarm://Garden~ab12/about/", "/sites/garden~ab12/about" },
            { "home", "/" }, { "swarm://home/wallet?tab=1", "/wallet?tab=1" }, { "https://swarm-space.lovable.app/brain#x", "/brain#x" },
            { "Https://swarm-space.lovable.app/brain", "/brain" }, { "bread & butter", "/sites?q=bread%20%26%20butter" }, { "Recipe: soup", "/sites?q=Recipe%3A%20soup" }
        };
        for (String[] page : pages) assertEquals(page[0], new Address.Target(page[1], null), Address.read(page[0]));
        assertEquals(new Address.Target(null, Uri.parse("https://example.com/a")), Address.read("example.com/a"));
        assertEquals(new Address.Target(null, Uri.parse("http://example.com")), Address.read("http://example.com"));
        // Another port or a user name makes it another address.
        assertEquals(null, Address.read("https://swarm-space.lovable.app:8443/").path());
        assertEquals(null, Address.read("https://swarm-space.lovable.app@evil.example/").path());
        for (String text : List.of("", "https://", "https://a b.example", "javascript:alert(1)", "file:///etc/passwd", "../x")) assertEquals(text, null, Address.read(text));

        String[][] links = {
            { "swarm://home/brain/join#peer-a", "/brain/join#peer-a" }, { "SWARM://home/connect?cell=u%2Fbob%2Fab#peer-a", "/connect?cell=u%2Fbob%2Fab#peer-a" },
            { "swarm://garden", "/sites/garden" }, { "swarm://example.com/", null }, { "swarm:javascript:alert(1)", null }, { "swarm://", null },
            { "https://swarm-space.lovable.app/brain", "/brain" }, { "https://example.com/", null }
        };
        for (String[] link : links) assertEquals(link[0], link[1], Address.linkPath(Uri.parse(link[0])));

        assertEquals("swarm://home/sites/edit/garden", Address.show(Home.origin() + "/sites/edit/garden"));
        assertEquals("", Address.show("https://example.com/"));
        for (String typed : List.of("swarm://garden", "swarm://garden/about", "swarm://home", "swarm://home/brain?a=1#b")) {
            assertEquals(typed, Address.show(Home.origin() + Address.read(typed).path()));
        }
        assertEquals(Uri.parse("https://example.com/a?b"), Address.secure(Uri.parse("http://example.com:80/a?b")));
        assertTrue(Address.opensHere(Uri.parse("https://duckduckgo.com/")));
        for (String other : List.of("https://metamask.app.link/x", "mailto:a@example.com", "intent://x", "file:///x")) assertFalse(other, Address.opensHere(Uri.parse(other)));
        assertEquals("/sites/garden", Address.pathIn("Look: swarm://garden"));

        String[][] names = {
            { "/", "Home" }, { "/new-tab", "New tab" }, { "/wallet?tab=1", "Wallet" }, { "/sites/garden~ab12", "garden" }, { "/sites/garden~ab12/about", "garden/about" },
            { "/sites?q=bread%20soup", "Search: bread soup" }, { "/sites/edit/garden~ab12", "Edit garden" }, { "/u/bob", "@bob" }, { "/meetings/tea/peer-1", "Meeting: tea" }
        };
        for (String[] name : names) assertEquals(name[0], name[1], Address.title(name[0]));
        assertEquals("/posts/1?a=b", Address.keepable("/posts/1?a=b#key"));
        assertEquals("https://example.com/a?b", Address.keepable("https://example.com/a?b#c"));
        assertEquals("example.com", Address.title("https://www.example.com/a"));
        for (String page : List.of("about:blank", "http://example.com/", "https://me@example.com/", "https://swarm.localhost/wallet", "/new-tab", "/hotbox/peer-1#secret", "/recover?id=1", "/auth", "@evil.example/")) assertEquals(page, null, Address.keepable(page));
    }

    private UiObject2 inBar(String id) {
        UiObject2 found = phone.wait(Until.findObject(By.res(test.getTargetContext().getPackageName(), id)), WAIT_MS);
        assertNotNull(id + " is in the bar", found);
        return found;
    }

    private void enter(String typed) {
        inBar("bar_address").click();
        waitFor("the address bar is in use", () -> inBar("bar_address").isFocused());
        inBar("bar_address").setText(typed);
        phone.pressEnter();
    }

    private void chooseBarPlace() {
        inBar("bar_menu").click();
        UiObject2 place = phone.wait(Until.findObject(By.text("Address bar at the bottom")), WAIT_MS);
        assertNotNull("the menu has the bar's place", place);
        place.click();
    }

    private int[] barAndPage() throws Exception {
        return onMain(() -> {
            int[] bar = new int[2];
            int[] page = new int[2];
            app.findViewById(R.id.bar).getLocationInWindow(bar);
            app.getBridge().getWebView().getLocationInWindow(page);
            return new int[] { bar[1], page[1] };
        });
    }

    @Test
    public void theBarMovesThroughTheApp() throws Exception {
        untilOpen();
        js("window.mark = 'same page'; 0");
        enter("swarm://garden~ab12");
        until("location.pathname === '/sites/garden~ab12'");
        waitFor("the keyboard goes away", () -> !inBar("bar_address").isFocused());
        assertEquals("swarm://garden~ab12", inBar("bar_address").getText());
        enter("home/download");
        until("location.pathname === '/download'");
        waitFor("the address follows", () -> "swarm://home/download".equals(inBar("bar_address").getText()));
        picture("bar-top");
        inBar("bar_new_tab").click();
        until("location.pathname === '/new-tab'");
        waitFor("a second tab is open", () -> "2".equals(inBar("bar_tabs").getText()));
        inBar("bar_home").click();
        until("location.pathname === '/'");
        assertEquals("moved without a fresh load", "same page", js("window.mark"));

        waitFor("the page is still", () -> "Refresh".equals(inBar("bar_reload").getContentDescription()));
        inBar("bar_reload").click();
        until("window.mark === undefined && " + DRAWN);
    }

    /** Presses what says this in the drawer or on a dialog. */
    private void press(String text) {
        UiObject2 found = phone.wait(Until.findObject(By.text(java.util.regex.Pattern.compile(java.util.regex.Pattern.quote(text), java.util.regex.Pattern.CASE_INSENSITIVE))), WAIT_MS);
        assertNotNull(text + " is on screen", found);
        found.click();
    }

    /** Changes what the open drawer lists. Its rows are pressed only once they are the new ones. */
    private void list(String name) {
        press(name);
        assertNotNull(name + " are listed", phone.wait(Until.findObject(By.text(name).selected(true)), WAIT_MS));
        SystemClock.sleep(500);
    }

    private void pressCross(String description) {
        UiObject2 found = phone.wait(Until.findObject(By.desc(description)), WAIT_MS);
        assertNotNull(description + " is on screen", found);
        found.click();
    }

    @Test
    public void tabsBookmarksAndHistoryInTheDrawer() throws Exception {
        untilOpen();
        js("window.mark = 'same page'; 0");
        enter("home/terms");
        until("location.pathname === '/terms'");
        inBar("bar_new_tab").click();
        until("location.pathname === '/new-tab'");
        enter("home/download");
        until("location.pathname === '/download'");

        inBar("bar_tabs").click();
        assertNotNull("both tabs are listed", phone.wait(Until.findObject(By.text("Terms")), WAIT_MS));
        SystemClock.sleep(1000);
        picture("drawer-tabs");
        list("Bookmarks");
        press("Bookmark this page");
        assertNotNull("the page is listed", phone.wait(Until.findObject(By.text("Download")), WAIT_MS));
        picture("drawer-bookmarks");
        list("Tabs");
        press("Terms");
        until("location.pathname === '/terms'");
        assertEquals("changed tabs without a fresh load", "same page", js("window.mark"));

        // Each tab has a Back of its own.
        inBar("bar_tabs").click();
        press("Download");
        until("location.pathname === '/download'");
        phone.pressBack();
        until("location.pathname === '/new-tab'");

        inBar("bar_tabs").click();
        list("History");
        picture("drawer-history");
        press("Terms");
        until("location.pathname === '/terms'");
        assertEquals("same page", js("window.mark"));

        // They are all there after a new start.
        stop();
        start();
        waitFor("the tabs are back", () -> "2".equals(inBar("bar_tabs").getText()));
        assertEquals("/terms", app.tabs.tabs.active.path());
        untilOpen();
        inBar("bar_tabs").click();
        pressCross("Close Terms");
        waitFor("one tab is left", () -> app.tabs.tabs.all().size() == 1);
        list("Bookmarks");
        pressCross("Remove Download from this list");
        assertNotNull("nothing is left", phone.wait(Until.findObject(By.text("No bookmarks yet.")), WAIT_MS));
        phone.pressBack();
    }

    @Test
    public void theBarGoesWhereTheMemberWantsIt() throws Exception {
        untilOpen();
        try {
            assertTrue("above the page at first", barAndPage()[0] < barAndPage()[1]);
            inBar("bar_menu").click();
            assertNotNull("the menu opens", phone.wait(Until.findObject(By.text("Address bar at the bottom")), WAIT_MS));
            picture("bar-menu");
            phone.pressBack();
            chooseBarPlace();
            waitFor("the bar is below the page", () -> barAndPage()[0] > barAndPage()[1]);
            SystemClock.sleep(1000);
            picture("bar-bottom");

            inBar("bar_address").click();
            waitFor("the keyboard opens", () -> shown("mInputShown=true"));
            assertTrue("the bar stays above the keyboard", inBar("bar_address").isFocused());
            SystemClock.sleep(1000);
            picture("bar-typing");
            phone.pressBack();
            waitFor("the page has the keys again", () -> !inBar("bar_address").isFocused());

            stop();
            start();
            waitFor("the choice is kept", () -> app.bar != null && app.bar.isAtBottom());
            inBar("bar_menu");
        } finally {
            if (app.bar.isAtBottom()) chooseBarPlace();
        }
        waitFor("the bar is above the page again", () -> barAndPage()[0] < barAndPage()[1]);
    }

    private static boolean shown(String state) throws IOException {
        ParcelFileDescriptor out = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand("dumpsys input_method");
        return new String(OfflineCopy.readAll(new ParcelFileDescriptor.AutoCloseInputStream(out))).contains(state);
    }

    /** Opens a site as the app does, leaves it running a while, closes it and gives the errors it wrote. */
    private String visit(String html, long forMs, String picture) throws Exception {
        js("window.left = undefined; Capacitor.Plugins.SwarmSites.open({ title: 'Garden', html: " + JSONObject.quote(html) + " }).then((value) => { window.left = value }, (error) => { window.left = { errors: ['open: ' + error] } }); 0");
        UiObject2 close = phone.wait(Until.findObject(By.desc("Close this site")), WAIT_MS);
        assertNotNull("the site's screen opened", close);
        SystemClock.sleep(forMs);
        if (picture != null) picture(picture);
        assertEquals("the app answers meanwhile", 2, js("1 + 1"));
        close.click();
        until("window.left");
        return ((JSONArray) js("window.left.errors")).join("\n");
    }

    @Test
    public void aHostileSiteGetsNothing() throws Exception {
        untilOpen();
        List<String> reached = new CopyOnWriteArrayList<>();
        try (ServerSocket tcp = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")); DatagramSocket udp = new DatagramSocket(0, InetAddress.getByName("0.0.0.0"))) {
            listen(() -> {
                try (Socket ignored = tcp.accept()) {
                    reached.add("tcp");
                }
            });
            listen(() -> {
                udp.receive(new DatagramPacket(new byte[2048], 2048));
                reached.add("udp");
            });
            String web = "https://127.0.0.1:" + tcp.getLocalPort();
            String rtc = "const p = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:" + udp.getLocalPort() + "' }] });"
                + "p.createDataChannel('x'); p.createOffer().then((offer) => p.setLocalDescription(offer));";

            // The app's own page can reach both, so the listeners work.
            js("{" + rtc + "} fetch('" + web + "/control').catch(() => {}); 0");
            long end = SystemClock.uptimeMillis() + 20_000;
            while (!(reached.contains("tcp") && reached.contains("udp")) && SystemClock.uptimeMillis() < end) SystemClock.sleep(200);
            assertTrue("control: " + reached, reached.contains("tcp") && reached.contains("udp"));
            js("location.reload(); 0");
            SystemClock.sleep(3000);
            until("window.Capacitor && " + DRAWN);
            reached.clear();

            String said = visit(
                """
                <!doctype html><meta name="viewport" content="width=device-width"><h1>Garden</h1>
                <link rel="preconnect" href="WEB"><link rel="dns-prefetch" href="WEB"><link rel="stylesheet" href="WEB/css"><img src="WEB/img">
                <iframe src="WEB/frame"></iframe>
                <script>
                const say = (name, value) => console.error('SAY ' + name + '=' + value);
                const attempt = (name, act) => { try { say(name, act()); } catch (error) { say(name, 'refused'); } };
                attempt('origin', () => self.origin);
                attempt('bridge', () => typeof androidBridge + typeof Capacitor);
                attempt('storage', () => localStorage.length);
                attempt('cookie', () => document.cookie);
                attempt('indexedDB', () => typeof indexedDB.open('x'));
                attempt('rtc', () => typeof RTCPeerConnection + typeof webkitRTCPeerConnection);
                attempt('popup', () => open('WEB/popup'));
                attempt('confirm', () => confirm('?'));
                const child = document.body.appendChild(document.createElement('iframe'));
                attempt('child', () => typeof child.contentWindow.RTCPeerConnection);
                const grandchild = document.createElement('iframe');
                grandchild.srcdoc = `<script>console.error('SAY nested=' + typeof RTCPeerConnection); RTC<\\/script>`;
                document.body.append(grandchild);
                navigator.mediaDevices?.getUserMedia({ audio: true }).then(() => say('microphone', 'open'), () => say('microphone', 'refused'));
                fetch('WEB/fetch').then(() => say('fetch', 'answered'), () => say('fetch', 'refused'));
                attempt('beacon', () => { navigator.sendBeacon('WEB/beacon'); return 'called'; });
                attempt('socket', () => { new WebSocket('WEB/ws'.replace('https', 'wss')); return 'called'; });
                setTimeout(() => { location = 'WEB/navigate'; }, 1500);
                setTimeout(() => say('stayed', location.hostname), 4000);
                </script>
                """.replace("WEB", web).replace("RTC<", rtc + "<"),
                9000,
                "site"
            );
            for (String expected : List.of(
                "origin=null", "bridge=undefinedundefined", "storage=refused", "cookie=refused", "indexedDB=refused", "rtc=undefinedundefined",
                "popup=null", "confirm=false", "child=refused", "fetch=refused", "stayed=site.invalid"
            )) assertTrue(expected + " in:\n" + said, said.contains("SAY " + expected));
            assertFalse(said, said.contains("microphone=open"));
            assertFalse(said, said.contains("nested=function"));
            assertEquals("nothing reached the network", List.of(), reached);
        }
    }

    @Test
    public void aStuckSiteHangsOnlyItself() throws Exception {
        untilOpen();
        assertTrue(visit("<script>console.error('stuck'); for (;;);</script>", 6000, null).contains("stuck"));
        // And the next one still opens, in a new process.
        assertTrue(visit("<script>console.error('fine')</script>", 4000, null).contains("fine"));
    }

    /** As when a member follows links from site to site: closing one must not take the next with it. */
    @Test
    public void aSiteOpenedStraightAfterAnotherStays() throws Exception {
        untilOpen();
        // Each opens the moment the one before it has closed, which is sooner than Android clears that one away.
        js("window.sitesClosed = 0; const next = () => Capacitor.Plugins.SwarmSites.open({ title: 'Site ' + window.sitesClosed, html: '<h1>Site</h1>' }).then(() => { if (++window.sitesClosed < 4) next(); }); next(); 0");
        for (int site = 0; site < 4; site++) {
            assertNotNull("site " + site + " opens", phone.wait(Until.findObject(By.text("Site " + site)), WAIT_MS));
            // Android may take ten seconds to do so.
            SystemClock.sleep(site == 0 ? 2000 : 12_000);
            assertEquals("site " + site + " is still open", site, js("window.sitesClosed"));
            UiObject2 close = phone.wait(Until.findObject(By.desc("Close this site")), WAIT_MS);
            assertNotNull("site " + site + " can be closed", close);
            close.click();
            int left = site + 1;
            waitFor("site " + site + " closes", () -> (int) js("window.sitesClosed") >= left);
        }
    }

    @Test
    public void aLinkOpensOnlyWhenTheMemberAgrees() throws Exception {
        untilOpen();
        // What the app puts ahead of a page (SITE_GUARD) writes this line when a link is tapped.
        String page = "<script>console.info('swarm-site-link https://example.com/'); console.info('swarm-site-link swarm://pond')</script>";
        js("window.left = undefined; Capacitor.Plugins.SwarmSites.open({ title: 'Garden', html: " + JSONObject.quote(page) + " }).then((value) => { window.left = value }); 0");
        assertNotNull("the member is asked", phone.wait(Until.findObject(By.text("swarm://pond")), WAIT_MS));
        assertEquals("nothing opens by itself", true, js("window.left === undefined"));
        UiObject2 open = phone.wait(Until.findObject(By.text(java.util.regex.Pattern.compile("open", java.util.regex.Pattern.CASE_INSENSITIVE)).enabled(true)), WAIT_MS);
        assertNotNull("the button comes alive", open);
        open.click();
        until("window.left");
        assertEquals("swarm://pond", js("window.left.link"));

        js("window.left = undefined; Capacitor.Plugins.SwarmSites.open({ title: 'Garden', html: " + JSONObject.quote(page) + " }).then((value) => { window.left = value }); 0");
        UiObject2 stay = phone.wait(Until.findObject(By.text(java.util.regex.Pattern.compile("stay here", java.util.regex.Pattern.CASE_INSENSITIVE))), WAIT_MS);
        assertNotNull("asked again on the next visit", stay);
        stay.click();
        UiObject2 close = phone.wait(Until.findObject(By.desc("Close this site")), WAIT_MS);
        assertNotNull("still on the page", close);
        close.click();
        until("window.left");
        assertEquals(true, js("window.left.link === undefined"));
    }

    @Test
    public void aLinkToAnotherPageOfTheSiteReachesTheApp() throws Exception {
        untilOpen();
        String page = "<script>console.info('swarm-site-link ../wallet'); console.info('swarm-site-link ./about#top')</script>";
        js("window.left = undefined; Capacitor.Plugins.SwarmSites.open({ title: 'Garden', html: " + JSONObject.quote(page) + " }).then((value) => { window.left = value }); 0");
        assertNotNull("the member is asked", phone.wait(Until.findObject(By.text("./about#top")), WAIT_MS));
        UiObject2 open = phone.wait(Until.findObject(By.text(java.util.regex.Pattern.compile("open", java.util.regex.Pattern.CASE_INSENSITIVE)).enabled(true)), WAIT_MS);
        assertNotNull("the button comes alive", open);
        open.click();
        until("window.left");
        assertEquals("./about#top", js("window.left.link"));
    }

    private interface Step {
        void run() throws IOException;
    }

    private static void listen(Step step) {
        Thread thread = new Thread(() -> {
            try {
                for (;;) step.run();
            } catch (IOException closed) {
                // The test is over.
            }
        });
        thread.setDaemon(true);
        thread.start();
    }

    @Test
    public void onlyANewerVersionOfThisAppIsTaken() throws Exception {
        String hash = "a".repeat(64);
        String list = "{\"app\":\"android\",\"version\":\"1.8.100\",\"files\":{\"Swarm-Browser.apk\":\"" + hash + "\"}}";
        assertEquals(new AppUpdate.Newest("1.8.100", hash), AppUpdate.read(list, "1.8.99"));
        assertEquals(null, AppUpdate.read(list, "1.8.100"));
        assertEquals(null, AppUpdate.read(list, "2.0.1"));
        for (String other : List.of(list.replace("android", "desktop"), list.replace("1.8.100", "1.9"), list.replace(hash, "x"), "{\"release\":9}", "oops")) {
            assertThrows(other, IOException.class, () -> AppUpdate.read(other, "1.8.99"));
        }
    }

    @Test
    public void aNewVersionIsOfferedInTheBar() throws Exception {
        untilOpen();
        String own = AppUpdate.versionOf(app);
        assertEquals("the page can tell that this app updates itself", own, run("return (await (await fetch('/version.json')).json()).app"));
        // There is no such file, as if it had been damaged.
        app.update.offer(new AppUpdate.Newest("99.0.0", "b".repeat(64)));
        inBar("bar_menu").click();
        UiObject2 newest = phone.wait(Until.findObject(By.text("Get the newest version: 99.0.0")), WAIT_MS);
        assertNotNull("the menu names it", newest);
        SystemClock.sleep(1000);
        picture("update-menu");
        newest.click();
        assertNotNull("the menu gets it", phone.wait(Until.findObject(By.text("Update to Swarm Browser 99.0.0?")), WAIT_MS));
        phone.pressBack();
        assertTrue("later is fine too", phone.wait(Until.gone(By.text("Update to Swarm Browser 99.0.0?")), WAIT_MS));
        inBar("bar_update").click();
        assertNotNull("it asks first", phone.wait(Until.findObject(By.text("Update to Swarm Browser 99.0.0?")), WAIT_MS));
        SystemClock.sleep(1000);
        picture("update");
        shell("appops set " + app.getPackageName() + " REQUEST_INSTALL_PACKAGES allow");
        phone.findObject(By.res("android", "button1")).click();
        until("location.pathname === '/download'");
    }

    /** Ends this very process when it works, so android.yml runs it by itself and looks at the app afterwards. */
    @Test
    public void theAppReplacesItself() throws Exception {
        assumeTrue(InstrumentationRegistry.getArguments().containsKey("replace"));
        untilOpen();
        app.update.install(new File(app.getPackageCodePath()));
        SystemClock.sleep(WAIT_MS);
    }
}
