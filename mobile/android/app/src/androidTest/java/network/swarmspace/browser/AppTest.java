package network.swarmspace.browser;

import static androidx.test.espresso.intent.Intents.intending;
import static androidx.test.espresso.intent.matcher.IntentMatchers.hasAction;
import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import androidx.test.core.app.ActivityScenario;
import androidx.test.espresso.intent.Intents;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.rule.GrantPermissionRule;
import androidx.test.uiautomator.By;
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
import java.util.concurrent.CopyOnWriteArrayList;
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

/** Runs the real app on a phone, on the copy of the site inside it, so the live site's state doesn't matter. */
@RunWith(AndroidJUnit4.class)
public class AppTest {

    private static final long WAIT_MS = 60_000;

    /** Says where a test is stuck instead of waiting for ever. */
    @Rule(order = 0)
    public Timeout limit = Timeout.seconds(180);

    @Rule(order = 1)
    public GrantPermissionRule permissions = GrantPermissionRule.grant(android.Manifest.permission.CAMERA, android.Manifest.permission.RECORD_AUDIO);

    private final UiDevice phone = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
    private ActivityScenario<MainActivity> app;

    @Before
    public void open() throws Exception {
        app = ActivityScenario.launch(MainActivity.class);
    }

    @After
    public void close() throws Exception {
        shell("svc wifi enable");
        shell("svc data enable");
        app.close();
    }

    /** Moves the app to its own copy of the site, with the network still there for everything else. */
    private void useCopy() throws Exception {
        app.onActivity((activity) -> {
            assertTrue(activity.connection.goOffline());
            activity.getBridge().getWebView().loadUrl(Address.APP_ORIGIN + "/?copy");
        });
        until("location.search === '?copy' && document.getElementById('root')?.innerText.trim().length > 40");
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
        app.onActivity((activity) -> activity.getBridge().getWebView().evaluateJavascript(script, answer::add));
        String json = answer.poll(20, TimeUnit.SECONDS);
        assertNotNull("the page answers: " + script, json);
        return new JSONTokener(json).nextValue();
    }

    private void until(String condition) throws Exception {
        long end = SystemClock.uptimeMillis() + WAIT_MS;
        while (!Boolean.TRUE.equals(js("!!(" + condition + ")"))) {
            if (SystemClock.uptimeMillis() > end) {
                picture("failed");
                throw new AssertionError("Never true: " + condition + "\n" + js("location.href + '\\n' + JSON.stringify(window.outcome) + '\\n' + document.body?.innerText.slice(0, 300)"));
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
        app.close();
        shell("svc wifi disable");
        shell("svc data disable");
        SystemClock.sleep(3000);
        app = ActivityScenario.launch(MainActivity.class);
        until("location.origin === '" + Address.APP_ORIGIN + "' && document.getElementById('root')?.innerText.trim().length > 40");
        app.onActivity((activity) -> assertTrue(activity.connection.isOffline()));
        picture("offline");
    }

    @Test
    public void callsWithCameraAndMicrophone() throws Exception {
        useCopy();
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
        useCopy();
        File saved = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir(), "saved.bin");
        Intents.init();
        try {
            intending(hasAction(Intent.ACTION_CREATE_DOCUMENT))
                .respondWith(new Instrumentation.ActivityResult(Activity.RESULT_OK, new Intent().setData(Uri.fromFile(saved))));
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
            long end = SystemClock.uptimeMillis() + WAIT_MS;
            while (saved.length() < 2000003 && SystemClock.uptimeMillis() < end) SystemClock.sleep(200);
        } finally {
            Intents.release();
        }
        byte[] expected = new byte[2000003];
        for (int i = 0; i < expected.length; i++) expected[i] = (byte) (i * 7);
        assertArrayEquals(expected, OfflineCopy.readAll(new FileInputStream(saved)));
    }

    @Test
    public void onlySwarmLinksOpenInside() throws Exception {
        useCopy();
        js("window.mark = 'same page'; 0");
        app.onActivity((activity) -> activity.startActivity(new Intent(activity, MainActivity.class)
            .setAction(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Look: https://swarm-space.network/download")));
        until("location.pathname === '/download'");
        assertEquals("moved without a fresh load", "same page", js("window.mark"));
        picture("download");

        Intents.init();
        try {
            intending(hasAction(Intent.ACTION_VIEW)).respondWith(new Instrumentation.ActivityResult(Activity.RESULT_OK, null));
            js("location.href = 'https://example.com/'; 0");
            long end = SystemClock.uptimeMillis() + WAIT_MS;
            while (Intents.getIntents().isEmpty() && SystemClock.uptimeMillis() < end) SystemClock.sleep(200);
            assertEquals(Uri.parse("https://example.com/"), Intents.getIntents().get(0).getData());
        } finally {
            Intents.release();
        }
        assertEquals("same page", js("window.mark"));
    }

    /** Opens a site as the app does, leaves it running a while, closes it and gives the errors it wrote. */
    private String visit(String html, long forMs, String picture) throws Exception {
        js("window.closed = undefined; Capacitor.Plugins.SwarmSites.open({ title: 'Garden', html: " + JSONObject.quote(html) + " }).then((value) => { window.closed = value }, (error) => { window.closed = { errors: ['open: ' + error] } }); 0");
        UiObject2 close = phone.wait(Until.findObject(By.desc("Close this site")), WAIT_MS);
        assertNotNull("the site's screen opened", close);
        SystemClock.sleep(forMs);
        if (picture != null) picture(picture);
        assertEquals("the app answers meanwhile", 2, js("1 + 1"));
        close.click();
        until("window.closed");
        return ((JSONArray) js("window.closed.errors")).join("\n");
    }

    @Test
    public void aHostileSiteGetsNothing() throws Exception {
        useCopy();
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
            until("window.Capacitor && document.getElementById('root')?.innerText.trim().length > 40");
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
        useCopy();
        assertTrue(visit("<script>console.error('stuck'); for (;;);</script>", 6000, null).contains("stuck"));
        // And the next one still opens, in a new process.
        assertTrue(visit("<script>console.error('fine')</script>", 4000, null).contains("fine"));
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
}
