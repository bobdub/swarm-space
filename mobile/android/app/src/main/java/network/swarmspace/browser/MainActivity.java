package network.swarmspace.browser;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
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
    private boolean startedAgain;
    private NearbyServer nearby;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        startedAgain = savedInstanceState != null;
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
        connection = new Connection(this);
        // Before the page is made, so that it never leaves the window while running.
        Library library = new Library(this);
        tabs = new BrowserTabs(this, library);
        bar = new BrowserBar(this, tabs, library);
        super.load();

        WebView page = bridge.getWebView();
        AppChrome chrome = new AppChrome(bridge, this);
        bridge.setWebViewClient(new AppPage(bridge, this, connection));
        page.setWebChromeClient(chrome);
        page.setDownloadListener((url, agent, disposition, type, length) -> AppPage.openOutside(this, Uri.parse(url)));
        nearby = new NearbyServer(Address.APP_ORIGIN, new LocalNetwork(this), NearbyNetwork.PORT);
        // Read by nearbyEndpoint in src/lib/p2p/signalingEndpoints.ts.
        String port = "window.swarmNearbyPort = " + nearby.start() + ";\n";
        WebViewCompat.addDocumentStartJavaScript(page, port + script("page.js"), Set.of(Address.APP_ORIGIN));
        // Capacitor has already asked for the home page, but without the script above.
        // Android starts a screen it ended again with the link it once had.
        tabs.start(startedAgain ? null : pathFrom(getIntent()));
        // Otherwise a phone with a keyboard would start in the address bar.
        page.requestFocus();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (chrome.leaveFullScreen()) return;
                // Peers stay connected while the app waits in the background.
                if (!tabs.step(-1)) moveTaskToBack(true);
            }
        });
    }

    private String script(String name) {
        try {
            return new String(OfflineCopy.readAll(getAssets().open("swarm/" + name)), StandardCharsets.UTF_8);
        } catch (IOException broken) {
            throw new IllegalStateException(broken);
        }
    }

    /** The SWARM page a link or shared text leads to, or null. */
    private static String pathFrom(Intent intent) {
        if (intent == null) return null;
        if (Intent.ACTION_SEND.equals(intent.getAction())) return Address.pathIn(intent.getCharSequenceExtra(Intent.EXTRA_TEXT));
        return Address.pathOf(intent.getData());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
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
                if (!"true".equals(taken)) page.loadUrl(Address.APP_ORIGIN + path);
            }
        );
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        if (connection != null) connection.close();
        if (tabs != null) tabs.end();
        if (bar != null) bar.close();
        if (nearby != null) nearby.stop();
    }
}
