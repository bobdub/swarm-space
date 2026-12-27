package network.swarmspace.browser;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    /** Not private for the tests. */
    Connection connection;
    BrowserBar bar;
    BrowserTabs tabs;
    AppUpdate update;
    AppChrome chrome;
    /** An app that is left open looks for new versions this often. */
    private static final long LOOK_MS = 3 * 60 * 60 * 1000L;
    private final Handler clock = new Handler(Looper.getMainLooper());
    /** The start before this one only moved the account, so its link has not been opened yet. */
    private static final String MOVING = "moving";
    private boolean startedAgain;
    private NearbyServer nearby;
    private Move move;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        startedAgain = savedInstanceState != null && !savedInstanceState.getBoolean(MOVING);
        registerPlugin(SwarmFiles.class);
        registerPlugin(SwarmSites.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void load() {
        // Without these, Capacitor would offer its functions to every frame, members' embeds included.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            TextView message = new TextView(this);
            message.setText(R.string.update_webview);
            message.setTextColor(0xFFFFFFFF);
            message.setTextSize(18);
            message.setPadding(64, 256, 64, 64);
            setContentView(message);
            return;
        }
        Home home = new Home(this);
        if (!home.settle()) {
            move = new Move(this);
            move.start((result) -> {
                String moved = result.optString("moved");
                if (moved.isEmpty()) home.notMoved();
                else home.moved(!moved.equals("nothing"));
                if ("space".equals(result.optString("failed"))) Toast.makeText(this, getString(R.string.move_needs_room, result.optLong("need") / 1_000_000), Toast.LENGTH_LONG).show();
                recreate();
            });
            return;
        }
        config = home.config();
        connection = new Connection(this, this::tellRelease);
        // Before the page is made, so that it never leaves the window while running.
        Library library = new Library(this);
        tabs = new BrowserTabs(this, library);
        bar = new BrowserBar(this, tabs, library);
        update = new AppUpdate(this);
        super.load();

        WebView page = bridge.getWebView();
        chrome = new AppChrome(bridge, this);
        bridge.setWebViewClient(new AppPage(bridge, this, connection));
        page.setWebChromeClient(chrome);
        page.setDownloadListener((url, agent, disposition, type, length) -> AppPage.openOutside(this, Uri.parse(url)));
        nearby = new NearbyServer(Home.origin(), new LocalNetwork(this), NearbyNetwork.PORT);
        // Read by nearbyEndpoint in src/lib/p2p/signalingEndpoints.ts.
        String port = "window.swarmNearbyPort = " + nearby.start() + ";\n";
        WebViewCompat.addDocumentStartJavaScript(page, port + script("page.js"), Set.of(Home.origin()));
        // Capacitor has already asked for the home page, but without the script above.
        // Android starts a screen it ended again with the link it once had.
        tabs.start(startedAgain ? null : pathFrom(getIntent()));
        clock.postDelayed(this::lookAgain, LOOK_MS);
        // Otherwise a phone with a keyboard would start in the address bar.
        tabs.view().requestFocus();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (chrome.leaveFullScreen()) return;
                // Peers stay connected while the app waits in the background.
                if (!tabs.step(-1)) moveTaskToBack(true);
            }
        });
    }

    private void lookAgain() {
        connection.save();
        update.look();
        clock.postDelayed(this::lookAgain, LOOK_MS);
    }

    /** Tells the page about a newer release of the site, which it then offers to move on to (appVersion.ts). */
    private void tellRelease(String stamp) {
        runOnUiThread(() -> {
            if (isDestroyed() || bridge == null) return;
            bridge.getWebView().evaluateJavascript("dispatchEvent(new CustomEvent('swarm:release', { detail: " + stamp + " })), 0", null);
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        if (update != null) update.resumed();
    }

    private String script(String name) {
        try {
            return new String(OfflineCopy.readAll(getAssets().open("swarm/" + name)), StandardCharsets.UTF_8);
        } catch (IOException broken) {
            throw new IllegalStateException(broken);
        }
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putBoolean(MOVING, move != null);
    }

    /** The SWARM page a link or shared text leads to, or null. */
    private static String pathFrom(Intent intent) {
        if (intent == null) return null;
        if (Intent.ACTION_SEND.equals(intent.getAction())) return Address.pathIn(intent.getCharSequenceExtra(Intent.EXTRA_TEXT));
        return Address.linkPath(intent.getData());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (bridge == null) {
            setIntent(intent); // for when the page is there
            return;
        }
        // Capacitor calls this during start too, when there is no page to move yet.
        String path = pathFrom(intent);
        if (path != null && intent != getIntent()) tabs.openTab(path);
    }

    /** Moves through the app's own router, so peers and meetings stay connected; loads afresh only if it isn't there. */
    void route(String path) {
        WebView page = bridge.getWebView();
        page.evaluateJavascript(
            "!dispatchEvent(new CustomEvent('swarm:open', { cancelable: true, detail: " + JSONObject.quote(path) + " }))",
            (taken) -> {
                if (!"true".equals(taken)) page.loadUrl(Home.origin() + path);
            }
        );
    }

    /** Deleting the account from this phone has to take the other copy along (wipeLocalSettings in src/lib/account/localWipe.ts). */
    void followWipe() {
        Home home = new Home(this);
        if (!home.hasOtherCopy()) return;
        WebView page = bridge.getWebView();
        page.evaluateJavascript(
            "localStorage.getItem('swarm-browser:wiped') !== null ||" +
                // Without this the page would leave no note after going back.
                " (localStorage.getItem('swarm-browser:moved') ?? localStorage.setItem('swarm-browser:moved', 'kept'), false)",
            (wiped) -> {
                if (!"true".equals(wiped)) return;
                Move.forget(this, Home.other(), () -> {
                    home.otherCopyIsGone();
                    page.evaluateJavascript("localStorage.setItem('swarm-browser:moved', 'wiped'); localStorage.removeItem('swarm-browser:wiped')", null);
                });
            }
        );
    }

    /** Starts again on the other copy of the account, after asking. Neither copy is changed. */
    void switchCopy() {
        new AlertDialog.Builder(this)
            .setTitle(Home.OWN.equals(Home.origin()) ? R.string.copy_back : R.string.copy_forward)
            .setMessage(R.string.copy_about)
            .setPositiveButton(R.string.copy_switch, (dialog, which) -> {
                new Home(this).switchCopy();
                recreate();
            })
            .setNegativeButton(android.R.string.cancel, null)
            .show();
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        clock.removeCallbacksAndMessages(null);
        if (update != null) update.close();
        if (move != null) move.stop();
        if (connection != null) connection.close();
        if (tabs != null) tabs.end();
        if (bar != null) bar.close();
        if (nearby != null) nearby.stop();
    }
}
