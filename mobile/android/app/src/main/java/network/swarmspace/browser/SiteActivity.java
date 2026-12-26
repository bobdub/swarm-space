package network.swarmspace.browser;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Process;
import android.webkit.ConsoleMessage;
import android.webkit.GeolocationPermissions;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.ProxyConfig;
import androidx.webkit.ProxyController;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Shows one member's site, which is a page somebody else wrote and is treated as
 * hostile. It is what desktop/src/siteSandbox.cjs is to the desktop app. The
 * screen runs in a process of its own (`:site`) with a data folder of its own, so
 * a site shares nothing with the account and can hang nothing but itself.
 * Everything is decided here, whatever the page asked for: no storage, permission,
 * dialog, file, way to another address, or network. The process ends with the screen.
 */
public class SiteActivity extends AppCompatActivity {

    static final String PAGE = "page";
    static final String TITLE = "title";
    static final String ERRORS = "errors";
    static final String LINK = "link";

    /** Never looked up: every request is answered here. */
    private static final Uri ADDRESS = Uri.parse("https://site.invalid/");
    private static final int MAX_ERRORS = 50;
    private static final int MAX_ERROR_LENGTH = 500;

    /** SITE_LINK in siteSandbox.ts: the console line that says a link was followed. The site's own scripts can write it too. */
    private static final String LINK_LINE = "swarm-site-link ";
    /** Only a member's site, or another page of this one, can be opened from here; the app checks the address again. */
    private static final Pattern SITE_LINK = Pattern.compile("swarm://[a-z0-9~-]{3,60}(/[a-z0-9-]{1,40})?/?|(?=[^?#])(\\./|/)?[a-z0-9-]{0,40}/?([?#]\\S{0,150})?", Pattern.CASE_INSENSITIVE);
    /** A page turned down this often is not asking for its reader any more. */
    private static final int MAX_REFUSALS = 3;
    /** A page could ask just as the member is about to tap. */
    private static final int STEADY_MS = 600;

    /** SITE_POLICY in src/lib/sites/siteSandbox.ts, and a sandbox around it, which gives the page an origin nothing shares. */
    private static final String POLICY = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
        + "img-src data: blob:; media-src data: blob:; font-src data:; frame-src 'none'; form-action 'none'; base-uri 'none'";

    /** WebRTC is the one way out that asks neither the policy nor the proxy, so no frame ever gets it. */
    private static final String NO_WEBRTC = "for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection'])"
        + " Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });";

    private final ArrayList<String> errors = new ArrayList<>();
    private WebView view;
    private AlertDialog question;
    private int refusals;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_site);
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.site_screen), (screen, insets) -> {
            Insets used = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            screen.setPadding(used.left, used.top, used.right, used.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        this.<TextView>findViewById(R.id.site_title).setText(getIntent().getStringExtra(TITLE));
        findViewById(R.id.site_close).setOnClickListener((button) -> close());
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                close();
            }
        });

        byte[] page = takePage();
        if (page == null) {
            close();
        } else if (canProtect()) {
            show(page);
        } else {
            TextView refusal = new TextView(this);
            refusal.setText(R.string.site_refused);
            refusal.setTextColor(0xFFFFFFFF);
            refusal.setTextSize(18);
            refusal.setPadding(48, 48, 48, 48);
            holder().addView(refusal);
        }
    }

    private static boolean canProtect() {
        return WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) && WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE);
    }

    private FrameLayout holder() {
        return findViewById(R.id.site_holder);
    }

    /** Reads the page and removes its file. Null if it is gone, as after Android restarts this screen. */
    private byte[] takePage() {
        String path = getIntent().getStringExtra(PAGE);
        if (path == null) return null;
        File file = new File(path);
        try {
            return OfflineCopy.readAll(new FileInputStream(file));
        } catch (IOException gone) {
            return null;
        } finally {
            file.delete();
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void show(byte[] page) {
        view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setBlockNetworkLoads(true);
        settings.setDomStorageEnabled(false);
        settings.setGeolocationEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSafeBrowsingEnabled(false); // it would ask a service about the address
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        view.setWebViewClient(new Fence(page));
        view.setWebChromeClient(new Refusals());
        WebViewCompat.addDocumentStartJavaScript(view, NO_WEBRTC, Set.of("*"));
        holder().addView(view);

        // Whatever connects without asking for a page is sent to a proxy that isn't there. It
        // counts for this whole process, which is why sites can't share the app's.
        ProxyConfig nowhere = new ProxyConfig.Builder().addProxyRule("127.0.0.1:1").removeImplicitRules().build();
        ProxyController.getInstance().setProxyOverride(nowhere, getMainExecutor(), () -> {
            if (view != null) view.loadUrl(ADDRESS.toString());
        });
    }

    private void report(String message) {
        if (message == null || errors.size() >= MAX_ERRORS) return;
        errors.add(message.substring(0, Math.min(message.length(), MAX_ERROR_LENGTH)));
    }

    /** Leaves for another member's site only if the member says so, on a dialog the page can't reach. */
    private void ask(String link) {
        if (question != null || refusals >= MAX_REFUSALS || isFinishing() || !SITE_LINK.matcher(link).matches()) return;
        question = new AlertDialog.Builder(this)
            .setTitle(R.string.link_question)
            .setMessage(link)
            .setPositiveButton(R.string.link_open, (dialog, which) -> close(link))
            .setNegativeButton(R.string.link_stay, (dialog, which) -> dialog.cancel())
            .setOnCancelListener((dialog) -> refusals++)
            .setOnDismissListener((dialog) -> question = null)
            .show();
        Button open = question.getButton(AlertDialog.BUTTON_POSITIVE);
        open.setEnabled(false);
        open.postDelayed(() -> open.setEnabled(true), STEADY_MS);
    }

    private void close() {
        close(null);
    }

    private void close(String link) {
        setResult(RESULT_OK, new Intent().putStringArrayListExtra(ERRORS, errors).putExtra(LINK, link));
        finish();
        // Nothing of this site may be left for the next one. Android has the answer by now. It must not
        // wait for onDestroy, which can come seconds later and would take the next site's screen along.
        Process.killProcess(Process.myPid());
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (question != null) question.dismiss();
        if (view != null) {
            holder().removeView(view);
            view.destroy();
            view = null;
        }
        // Closed by Android rather than by close().
        if (isFinishing()) Process.killProcess(Process.myPid());
    }

    /** Answers for the site's own page and nothing else, and never lets it leave. */
    private final class Fence extends WebViewClient {

        private final byte[] page;

        Fence(byte[] page) {
            this.page = page;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView from, WebResourceRequest request) {
            if (!request.isForMainFrame() || !ADDRESS.equals(request.getUrl())) return OfflineCopy.refusal(403, "Forbidden");
            Map<String, String> headers = Map.of(
                "Content-Security-Policy", POLICY,
                "Cache-Control", "no-store",
                "Referrer-Policy", "no-referrer",
                "X-DNS-Prefetch-Control", "off"
            );
            return new WebResourceResponse("text/html", "utf-8", 200, "OK", headers, new ByteArrayInputStream(page));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView from, WebResourceRequest request) {
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView from, RenderProcessGoneDetail detail) {
            report("The site stopped because it used too much memory or crashed");
            close();
            return true;
        }
    }

    private final class Refusals extends WebChromeClient {

        @Override
        public boolean onConsoleMessage(ConsoleMessage said) {
            if (said.messageLevel() == ConsoleMessage.MessageLevel.ERROR) report(said.message());
            else if (said.message() != null && said.message().startsWith(LINK_LINE)) ask(said.message().substring(LINK_LINE.length()));
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            request.deny();
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            callback.invoke(origin, false, false);
        }

        @Override
        public boolean onShowFileChooser(WebView from, ValueCallback<Uri[]> chosen, FileChooserParams asked) {
            chosen.onReceiveValue(null);
            return true;
        }

        @Override
        public boolean onJsAlert(WebView from, String url, String message, JsResult result) {
            result.cancel();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView from, String url, String message, JsResult result) {
            result.cancel();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView from, String url, String message, String value, JsPromptResult result) {
            result.cancel();
            return true;
        }

        @Override
        public boolean onJsBeforeUnload(WebView from, String url, String message, JsResult result) {
            result.confirm();
            return true;
        }
    }
}
