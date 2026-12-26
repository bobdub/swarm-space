package network.swarmspace.browser;

import android.content.res.AssetManager;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * One complete release of the site on this phone: the one inside the app, or one
 * saved since. The same rules as desktop/src/offlineCopy.cjs, on the same list
 * (offline-files.json, written by build/offlineFiles.ts).
 */
final class OfflineCopy {

    static final String LIST = "offline-files.json";
    private static final String BUNDLED = "public";
    private static final int DOWNLOADS_AT_ONCE = 6;
    private static final Pattern SAFE_NAME = Pattern.compile("[\\w@.() -]+(/[\\w@.() -]+)*");
    private static final Pattern SHA256 = Pattern.compile("[0-9a-f]{64}");

    private static final Map<String, String> TYPES = Map.ofEntries(
        Map.entry("html", "text/html"),
        Map.entry("js", "text/javascript"),
        Map.entry("css", "text/css"),
        Map.entry("json", "application/json"),
        Map.entry("txt", "text/plain"),
        Map.entry("svg", "image/svg+xml"),
        Map.entry("png", "image/png"),
        Map.entry("jpg", "image/jpeg"),
        Map.entry("webp", "image/webp"),
        Map.entry("mp3", "audio/mpeg"),
        Map.entry("ogg", "audio/ogg"),
        Map.entry("wasm", "application/wasm"),
        Map.entry("glb", "model/gltf-binary"),
        Map.entry("woff2", "font/woff2")
    );

    /** Gets one file of the live site. */
    interface Host {
        byte[] get(String name) throws IOException;
    }

    private interface Folder {
        InputStream open(String name) throws IOException;
    }

    final int release;
    private final String id;
    private final String list;
    private final Map<String, String> files;
    private final Folder folder;

    private OfflineCopy(String list, Folder folder) throws IOException {
        try {
            JSONObject raw = new JSONObject(list);
            release = raw.getInt("release");
            id = raw.getString("id");
            files = new HashMap<>();
            read(raw.getJSONObject("files"));
            // Kept apart only for older apps, which would refuse the whole release over them.
            if (raw.has("frames")) read(raw.getJSONObject("frames"));
        } catch (JSONException error) {
            throw new IOException("Unusable file list", error);
        }
        if (!files.containsKey("index.html")) throw new IOException("The file list has no page");
        this.list = list;
        this.folder = folder;
    }

    private void read(JSONObject named) throws IOException, JSONException {
        for (Iterator<String> names = named.keys(); names.hasNext(); ) {
            String name = names.next();
            String hash = named.getString(name);
            boolean safe = SAFE_NAME.matcher(name).matches() && !List.of(name.split("/")).contains("..") && SHA256.matcher(hash).matches();
            if (!safe) throw new IOException("Unusable file list: " + name);
            files.put(name, hash);
        }
    }

    private static OfflineCopy open(Folder folder) {
        try {
            return new OfflineCopy(new String(readAll(folder.open(LIST)), StandardCharsets.UTF_8), folder);
        } catch (IOException missing) {
            return null;
        }
    }

    private static Folder in(File dir) {
        return (name) -> new FileInputStream(new File(dir, name));
    }

    /** Every complete copy, newest first: the one that came with the app, and those saved since. */
    static List<OfflineCopy> all(AssetManager assets, File savedDir) {
        List<OfflineCopy> found = new ArrayList<>();
        OfflineCopy bundled = open((name) -> assets.open(BUNDLED + "/" + name));
        if (bundled != null) found.add(bundled);
        for (File dir : foldersIn(savedDir)) {
            OfflineCopy copy = dir.getName().endsWith(".part") ? null : open(in(dir));
            if (copy != null) found.add(copy);
        }
        found.sort((a, b) -> Integer.compare(b.release, a.release));
        return found;
    }

    private static File[] foldersIn(File dir) {
        File[] found = dir.listFiles(File::isDirectory);
        return found == null ? new File[0] : found;
    }

    /**
     * Answers a path of the site as its host would, from the newest copy. A page
     * opened before an update still finds its files in the older ones.
     */
    static WebResourceResponse respond(List<OfflineCopy> copies, String path) {
        String name = path == null || path.isEmpty() ? "" : path.substring(1);
        for (OfflineCopy copy : copies) {
            if (copy.files.containsKey(name)) return copy.send(name);
        }
        // Pages such as /brain have no file: the app itself routes them.
        if (name.matches("(?i).*\\.[a-z0-9]{2,5}")) return refusal(404, "Not Found");
        return copies.get(0).send("index.html");
    }

    /** What the site's version.json says. */
    WebResourceResponse version() {
        byte[] json = ("{\"release\":" + release + ",\"id\":" + JSONObject.quote(id) + "}").getBytes(StandardCharsets.UTF_8);
        return new WebResourceResponse("application/json", null, 200, "OK", Map.of("Cache-Control", "no-store"), new ByteArrayInputStream(json));
    }

    private WebResourceResponse send(String name) {
        String type = TYPES.get(name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT));
        if (type == null) type = "application/octet-stream";
        String charset = type.startsWith("text/") ? "utf-8" : null;
        try {
            return new WebResourceResponse(
                type, charset, 200, "OK",
                Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"),
                folder.open(name)
            );
        } catch (IOException gone) {
            return refusal(404, "Not Found");
        }
    }

    /** An empty answer, so that a request never goes on to the network. */
    static WebResourceResponse refusal(int status, String reason) {
        return empty(status, reason, Map.of("Cache-Control", "no-store"));
    }

    static WebResourceResponse empty(int status, String reason, Map<String, String> headers) {
        return new WebResourceResponse("text/plain", "utf-8", status, reason, headers, new ByteArrayInputStream(new byte[0]));
    }

    /**
     * Saves the release the host serves now, if it is newer than `current`.
     * Unchanged files are taken from there. Every file is checked against the
     * list, and the folder gets its final name only once complete.
     */
    static boolean saveNewest(Host host, File savedDir, OfflineCopy current) throws IOException {
        OfflineCopy live = new OfflineCopy(new String(host.get(LIST), StandardCharsets.UTF_8), null);
        if (current != null && live.release <= current.release) return false;

        File dir = new File(savedDir, String.valueOf(live.release));
        File part = new File(savedDir, live.release + ".part");
        delete(part);
        ExecutorService workers = Executors.newFixedThreadPool(DOWNLOADS_AT_ONCE);
        try {
            List<Future<?>> saves = new ArrayList<>();
            for (String name : live.files.keySet()) {
                saves.add(workers.submit(() -> {
                    write(new File(part, name), live.fetch(name, host, current));
                    return null;
                }));
            }
            for (Future<?> save : saves) save.get();
            write(new File(part, LIST), live.list.getBytes(StandardCharsets.UTF_8));
            delete(dir);
            if (!part.renameTo(dir)) throw new IOException("The copy could not be put in place");
        } catch (ExecutionException error) {
            throw new IOException(error.getCause());
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new IOException(stopped);
        } finally {
            workers.shutdownNow();
            delete(part);
        }
        // The app may be running from `current` meanwhile: that one goes with the next update.
        String keep = current == null ? "" : String.valueOf(current.release);
        for (File old : foldersIn(savedDir)) {
            if (!old.equals(dir) && !old.getName().equals(keep)) delete(old);
        }
        return true;
    }

    private byte[] fetch(String name, Host host, OfflineCopy current) throws IOException {
        String hash = files.get(name);
        if (current != null && hash.equals(current.files.get(name))) {
            try {
                byte[] old = readAll(current.folder.open(name));
                if (hash.equals(sha256(old))) return old;
            } catch (IOException unreadable) {
                // The host still has it.
            }
        }
        byte[] bytes = host.get(name);
        if (!hash.equals(sha256(bytes))) throw new IOException(name + " is not the listed file");
        return bytes;
    }

    static byte[] readAll(InputStream from) throws IOException {
        try (InputStream in = from) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            for (int read = in.read(buffer); read >= 0; read = in.read(buffer)) out.write(buffer, 0, read);
            return out.toByteArray();
        }
    }

    private static void write(File file, byte[] bytes) throws IOException {
        File parent = file.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs() && !parent.isDirectory()) throw new IOException("No folder for " + file.getName());
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
    }

    private static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File each : inside) delete(each);
        file.delete();
    }

    static String sha256(byte[] bytes) {
        try {
            StringBuilder hex = new StringBuilder();
            for (byte each : MessageDigest.getInstance("SHA-256").digest(bytes)) hex.append(String.format(Locale.ROOT, "%02x", each));
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
