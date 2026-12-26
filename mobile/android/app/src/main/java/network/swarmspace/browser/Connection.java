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
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/**
 * Where the app's pages come from, as in desktop/src/connection.cjs: always the
 * newest checked copy on this phone, and a host only for what that copy can't give
 * (`fromHost`). The address
 * is only the name under which the web view keeps the member's account (Home.java).
 */
final class Connection {

    private static final String TAG = "SwarmConnection";
    /** Only its clock is read. */
    private static final String CLOCK = "https://github.com/robots.txt";
    private static final int CLOCK_WAIT_MS = 6000;
    /** For a file that comes from the hosted site, when this phone's own is missing or damaged. */
    private static final int HOST_WAIT_MS = 15_000;
    private static final int DOWNLOAD_WAIT_MS = 30_000;
    /** A release is several megabytes, so on mobile data the copy is renewed at most this often. */
    private static final long METERED_RENEWAL_MS = 24 * 60 * 60 * 1000L;

    private final Context context;
    private final File savedDir;
    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private final AtomicBoolean saving = new AtomicBoolean();
    /** Newest first. Read again for each page, so a refresh moves on to a release saved meanwhile. */
    private volatile List<OfflineCopy> copies = List.of();
    /** The page came from a host, so files this phone doesn't know are that page's. */
    private volatile boolean hosted;
    /** Told a release that was saved, as version.json would name it. Not on the main thread. */
    private final Consumer<String> onSaved;

    Connection(Context context, Consumer<String> onSaved) {
        this.onSaved = onSaved;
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
        if (isVersion && !from.isEmpty() && !hosted) return from.get(0).version(AppUpdate.versionOf(context));

        String name = OfflineCopy.fileFor(url.getPath());
        boolean isPage = name.equals(OfflineCopy.PAGE);
        byte[] bytes = OfflineCopy.find(from, name);
        if (bytes != null) {
            if (isPage) hosted = false;
            return OfflineCopy.send(name, bytes);
        }
        Set<String> hashes = OfflineCopy.hashesOf(from, name);
        if (!isPage && hashes.isEmpty() && !hosted && !from.isEmpty()) return OfflineCopy.refusal(404, "Not Found");
        bytes = fromHost(name, isPage || hosted || from.isEmpty() ? null : hashes);
        if (bytes != null && isPage) hosted = true;
        if (bytes != null) return OfflineCopy.send(name, bytes);
        return isPage ? OfflineCopy.refusal(503, "No Copy") : OfflineCopy.refusal(404, "Not Found");
    }

    /** The hosted site's own file, or null. Only one with a hash in `hashes` counts, when there are any to go by. */
    private static byte[] fromHost(String name, Set<String> hashes) {
        try {
            HttpURLConnection asked = ask(Home.HOSTED + "/" + (name.equals(OfflineCopy.PAGE) ? "" : Uri.encode(name, "/")), HOST_WAIT_MS);
            try {
                // It answers with its page for a file it doesn't have.
                String type = asked.getContentType();
                boolean isPage = type != null && type.contains("text/html");
                if (asked.getResponseCode() != 200 || isPage != name.endsWith(".html")) return null;
                byte[] bytes = OfflineCopy.readAll(asked.getInputStream());
                if (hashes != null && !hashes.contains(OfflineCopy.sha256(bytes))) return null;
                Log.w(TAG, name + " came from " + Home.HOSTED);
                return bytes;
            } finally {
                asked.disconnect();
            }
        } catch (IOException unreachable) {
            return null;
        }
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
                if (OfflineCopy.saveNewest(new Updates((name) -> download(Updates.ADDRESS + "/" + name), Updates.PUBLIC_KEY), savedDir, current)) {
                    Log.i(TAG, "The saved copy is up to date");
                    onSaved.accept(OfflineCopy.all(context.getAssets(), savedDir).get(0).stamp().toString());
                }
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

    static InputStream download(String url) throws IOException {
        HttpURLConnection asked = ask(url, DOWNLOAD_WAIT_MS);
        if (asked.getResponseCode() == 200) return asked.getInputStream();
        asked.disconnect();
        throw new IOException(url + ": HTTP " + asked.getResponseCode());
    }

    void close() {
        background.shutdownNow();
    }
}
