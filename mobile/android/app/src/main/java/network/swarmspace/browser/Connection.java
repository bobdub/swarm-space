package network.swarmspace.browser;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Where the app's pages come from, as in desktop/src/connection.cjs. Normally
 * that is the live site, untouched. When the site can't be reached, `goOffline`
 * answers its address from the copy on this phone: the address stays the same,
 * so the account and everything stored under it are there either way. The next
 * page load that finds the site back returns to it.
 */
final class Connection {

    private static final String TAG = "SwarmConnection";
    private static final int HOST_WAIT_MS = 6000;
    private static final int DOWNLOAD_WAIT_MS = 30_000;
    /** A release is several megabytes, so on mobile data the copy is renewed at most this often. */
    private static final long METERED_RENEWAL_MS = 24 * 60 * 60 * 1000L;

    private final Context context;
    private final File savedDir;
    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private final AtomicBoolean saving = new AtomicBoolean();
    /** Not null while offline: what answers for the site. */
    private volatile OfflineCopy copy;
    private volatile boolean askHost;

    Connection(Context context) {
        this.context = context.getApplicationContext();
        this.savedDir = new File(context.getFilesDir(), "offline-copy");
    }

    boolean isOffline() {
        return copy != null;
    }

    /** False if there is no copy to use. */
    boolean goOffline() {
        if (copy != null) return true;
        // The page that just failed comes from the copy, whatever the host says now.
        askHost = false;
        copy = OfflineCopy.newest(context.getAssets(), savedDir);
        return copy != null;
    }

    /** Null leaves the request to the network. Called off the main thread. */
    WebResourceResponse answer(WebResourceRequest request) {
        OfflineCopy from = copy;
        Uri url = request.getUrl();
        if (from == null || !Address.isApp(url) || !"GET".equals(request.getMethod())) return null;
        // The network clock and the update check only mean something from the host.
        if ("/version.json".equals(url.getPath()) || url.getQueryParameterNames().contains("clock")) return null;
        if (request.isForMainFrame()) {
            boolean ask = askHost;
            askHost = true;
            if (ask && hostServes(url)) {
                copy = null;
                return null;
            }
            // A release saved since then starts with a page, never in the middle of one.
            OfflineCopy newest = OfflineCopy.newest(context.getAssets(), savedDir);
            if (newest != null) copy = from = newest;
        }
        return from.respond(url.getPath());
    }

    /** Asks for the very page, because a host in trouble may still serve other files. */
    private static boolean hostServes(Uri page) {
        try {
            HttpURLConnection asked = ask(page.toString(), HOST_WAIT_MS);
            try {
                return asked.getResponseCode() == 200;
            } finally {
                asked.disconnect();
            }
        } catch (IOException unreachable) {
            return false;
        }
    }

    private static HttpURLConnection ask(String url, int waitMs) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(waitMs);
        connection.setReadTimeout(waitMs);
        connection.setUseCaches(false);
        connection.setRequestProperty("Cache-Control", "no-cache");
        return connection;
    }

    /** Brings the offline copy up to date with the newest published release, in the background. */
    void save() {
        if (isCostly() || !saving.compareAndSet(false, true)) return;
        background.execute(() -> {
            try {
                OfflineCopy current = OfflineCopy.newest(context.getAssets(), savedDir);
                if (OfflineCopy.saveNewest(new Updates(Connection::download, Updates.PUBLIC_KEY), savedDir, current)) Log.i(TAG, "The offline copy is up to date");
            } catch (IOException | RuntimeException error) {
                Log.w(TAG, "Offline copy not updated", error);
            } finally {
                saving.set(false);
            }
        });
    }

    private boolean isCostly() {
        ConnectivityManager network = context.getSystemService(ConnectivityManager.class);
        return network.isActiveNetworkMetered() && System.currentTimeMillis() - savedDir.lastModified() < METERED_RENEWAL_MS;
    }

    private static InputStream download(String name) throws IOException {
        HttpURLConnection asked = ask(Updates.ADDRESS + "/" + name, DOWNLOAD_WAIT_MS);
        if (asked.getResponseCode() == 200) return asked.getInputStream();
        asked.disconnect();
        throw new IOException(name + ": HTTP " + asked.getResponseCode());
    }

    void close() {
        background.shutdownNow();
    }
}
