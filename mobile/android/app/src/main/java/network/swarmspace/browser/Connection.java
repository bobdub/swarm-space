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
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Where the app's pages come from, as in desktop/src/connection.cjs: always the
 * newest checked copy on this phone, never the host the address names. The address
 * is only the name under which the web view keeps the member's account, so changing
 * it would strand the account.
 */
final class Connection {

    private static final String TAG = "SwarmConnection";
    /** Only its clock is read. */
    private static final String CLOCK = "https://github.com/robots.txt";
    private static final int CLOCK_WAIT_MS = 6000;
    private static final int DOWNLOAD_WAIT_MS = 30_000;
    /** A release is several megabytes, so on mobile data the copy is renewed at most this often. */
    private static final long METERED_RENEWAL_MS = 24 * 60 * 60 * 1000L;

    private final Context context;
    private final File savedDir;
    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private final AtomicBoolean saving = new AtomicBoolean();
    /** Newest first. Read again for each page, so a refresh moves on to a release saved meanwhile. */
    private volatile List<OfflineCopy> copies = List.of();

    Connection(Context context) {
        this.context = context.getApplicationContext();
        this.savedDir = new File(context.getFilesDir(), "offline-copy");
    }

    private List<OfflineCopy> look() {
        copies = OfflineCopy.all(context.getAssets(), savedDir);
        return copies;
    }

    /** Null leaves the request to the network, which only other addresses get. Called off the main thread. */
    WebResourceResponse answer(WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!Address.isApp(url)) return null;
        if (url.getQueryParameterNames().contains("clock")) return clock();
        if (!"GET".equals(request.getMethod()) && !"HEAD".equals(request.getMethod())) return OfflineCopy.refusal(405, "Method Not Allowed");
        boolean isVersion = "/version.json".equals(url.getPath());
        List<OfflineCopy> from = request.isForMainFrame() || isVersion || copies.isEmpty() ? look() : copies;
        if (from.isEmpty()) return OfflineCopy.refusal(500, "No Copy");
        return isVersion ? from.get(0).version() : OfflineCopy.respond(from, url.getPath());
    }

    /** The page can't tell the time from files on the phone, so it gets another server's. */
    private static WebResourceResponse clock() {
        try {
            HttpURLConnection asked = ask(CLOCK, CLOCK_WAIT_MS);
            try {
                asked.setRequestMethod("HEAD");
                String date = asked.getHeaderField("Date");
                if (date != null) return OfflineCopy.empty(200, "OK", Map.of("Cache-Control", "no-store", "Date", date));
            } finally {
                asked.disconnect();
            }
        } catch (IOException offline) {
            // The page keeps the clock it has.
        }
        return OfflineCopy.refusal(503, "Offline");
    }

    private static HttpURLConnection ask(String url, int waitMs) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(waitMs);
        connection.setReadTimeout(waitMs);
        connection.setUseCaches(false);
        connection.setRequestProperty("Cache-Control", "no-cache");
        return connection;
    }

    /** Brings the saved copy up to date with the newest published release, in the background. */
    void save() {
        if (isCostly() || !saving.compareAndSet(false, true)) return;
        background.execute(() -> {
            try {
                List<OfflineCopy> found = OfflineCopy.all(context.getAssets(), savedDir);
                OfflineCopy current = found.isEmpty() ? null : found.get(0);
                if (OfflineCopy.saveNewest(new Updates(Connection::download, Updates.PUBLIC_KEY), savedDir, current)) Log.i(TAG, "The saved copy is up to date");
            } catch (IOException | RuntimeException error) {
                Log.w(TAG, "The saved copy was not updated", error);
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
