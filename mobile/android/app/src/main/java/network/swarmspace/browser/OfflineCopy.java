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
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * One complete release of the site on this phone: the one inside the app, or one
 * saved since. The same rules as desktop/src/offlineCopy.cjs, on the same list
 * (offline-files.json, written by build/offlineFiles.ts).
 */
final class OfflineCopy {

    static final String LIST = "offline-files.json";
    static final String PAGE = "index.html";
    private static final String BUNDLED = "public";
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

    private interface Folder {
        InputStream open(String name) throws IOException;
    }

    final int release;
    private final String id;
    private final String list;
    private final Set<String> hosts = new HashSet<>();
    private final Map<String, String> files;
    private final Folder folder;

    private OfflineCopy(String list, Folder folder) throws IOException {
        try {
            JSONObject raw = new JSONObject(list);
            release = raw.getInt("release");
            id = raw.getString("id");
            // Releases from before the app had its own address don't name any.
            JSONArray named = raw.has("hosts") ? raw.getJSONArray("hosts") : new JSONArray().put(Home.host(Home.HOSTED));
            for (int i = 0; i < named.length(); i++) hosts.add(named.getString(i));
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

    /** Under an address it doesn't know, a release would run the test network, not the member's. */
    private boolean fits() {
        return hosts.contains(Home.host(Home.origin()));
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

    /** Every complete copy that fits the address in use, newest first: the one that came with the app, and those saved since. */
    static List<OfflineCopy> all(AssetManager assets, File savedDir) {
        List<OfflineCopy> found = new ArrayList<>();
        OfflineCopy bundled = open((name) -> assets.open(BUNDLED + "/" + name));
        if (bundled != null && bundled.fits()) found.add(bundled);
        for (File dir : foldersIn(savedDir)) {
            OfflineCopy copy = dir.getName().endsWith(".part") ? null : open(in(dir));
            if (copy != null && copy.fits()) found.add(copy);
        }
        found.sort((a, b) -> Integer.compare(b.release, a.release));
        return found;
    }

    private static File[] foldersIn(File dir) {
        File[] found = dir.listFiles(File::isDirectory);
        return found == null ? new File[0] : found;
    }

    /** Which file of the site a path means. Pages such as /brain have none: the app itself routes them. */
    static String fileFor(String path) {
        String name = path == null || path.isEmpty() ? "" : path.substring(1);
        return name.matches("(?i).*\\.[a-z0-9]{2,5}") ? name : PAGE;
    }

    /**
     * Finds a file of the site, newest copy first, so a page opened before an update
     * still finds its own. The page itself comes only from the newest: an older build
     * could spoil newer data. Null when it is missing or damaged.
     */
    static byte[] find(List<OfflineCopy> copies, String name) {
        for (OfflineCopy copy : copies) {
            if (!copy.files.containsKey(name)) continue;
            byte[] bytes = copy.sound(name);
            if (bytes != null || name.equals(PAGE)) return bytes;
        }
        return null;
    }

    /** The hashes that a file may have, from every copy that lists it. */
    static Set<String> hashesOf(List<OfflineCopy> copies, String name) {
        Set<String> hashes = new HashSet<>();
        for (OfflineCopy copy : copies) {
            if (copy.files.containsKey(name)) hashes.add(copy.files.get(name));
        }
        return hashes;
    }

    private byte[] sound(String name) {
        byte[] bytes = unchanged(name, files.get(name));
        if (bytes != null || !name.equals(PAGE)) return bytes;
        try {
            // Copies saved by apps up to 1.3 have the host's badge in this one file, before its end.
            bytes = readAll(folder.open(name));
            String page = new String(bytes, StandardCharsets.UTF_8);
            return page.contains("lovable-badge") && page.stripTrailing().endsWith("</html>") ? bytes : null;
        } catch (IOException gone) {
            return null;
        }
    }

    /** Which release this is, as the site's version.json says it. */
    JSONObject stamp() {
        try {
            return new JSONObject().put("release", release).put("id", id);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** What version.json answers. `app` is the app's own version: one without it can't update itself (src/lib/app/oldApp.ts). */
    WebResourceResponse version(String app) {
        byte[] json;
        try {
            json = stamp().put("app", app).toString().getBytes(StandardCharsets.UTF_8);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        return new WebResourceResponse("application/json", null, 200, "OK", Map.of("Cache-Control", "no-store"), new ByteArrayInputStream(json));
    }

    /** A file as the site's host would send it. */
    static WebResourceResponse send(String name, byte[] bytes) {
        String type = TYPES.get(name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT));
        if (type == null) type = "application/octet-stream";
        return new WebResourceResponse(
            type, type.startsWith("text/") ? "utf-8" : null, 200, "OK",
            Map.of("Cache-Control", "no-store", "X-Content-Type-Options", "nosniff"),
            new ByteArrayInputStream(bytes)
        );
    }

    /** An empty answer, so that a request never goes on to the network. */
    static WebResourceResponse refusal(int status, String reason) {
        return empty(status, reason, Map.of("Cache-Control", "no-store"));
    }

    static WebResourceResponse empty(int status, String reason, Map<String, String> headers) {
        return new WebResourceResponse("text/plain", "utf-8", status, reason, headers, new ByteArrayInputStream(new byte[0]));
    }

    /**
     * Saves the newest published release, if it is newer than `current` and fits the address in use.
     * Unchanged files are taken from there. The list's signature is proven first
     * (Updates.java), then every file is checked against it, and the folder gets
     * its final name only once complete.
     */
    static boolean saveNewest(Updates updates, File savedDir, OfflineCopy current) throws IOException {
        OfflineCopy next = new OfflineCopy(updates.list(), null);
        if (!next.fits() || (current != null && next.release <= current.release)) return false;

        File dir = new File(savedDir, String.valueOf(next.release));
        File part = new File(savedDir, next.release + ".part");
        delete(part);
        try {
            Set<String> missing = new HashSet<>();
            for (String name : next.files.keySet()) {
                byte[] kept = current == null ? null : current.unchanged(name, next.files.get(name));
                if (kept == null) missing.add(name);
                else write(new File(part, name), kept);
            }
            if (!missing.isEmpty()) {
                updates.files(next.release, Set.copyOf(missing), (name, bytes) -> {
                    if (!missing.contains(name)) return;
                    if (!next.files.get(name).equals(sha256(bytes))) throw new IOException(name + " is not the listed file");
                    write(new File(part, name), bytes);
                    missing.remove(name);
                });
            }
            if (!missing.isEmpty()) throw new IOException("The update lacks " + missing.iterator().next());
            write(new File(part, LIST), next.list.getBytes(StandardCharsets.UTF_8));
            delete(dir);
            if (!part.renameTo(dir)) throw new IOException("The copy could not be put in place");
        } finally {
            delete(part);
        }
        // The app may be running from `current` meanwhile: that one goes with the next update.
        String keep = current == null ? "" : String.valueOf(current.release);
        for (File old : foldersIn(savedDir)) {
            if (!old.equals(dir) && !old.getName().equals(keep)) delete(old);
        }
        return true;
    }

    /** This copy's file, if it is the very one listed. */
    private byte[] unchanged(String name, String hash) {
        if (!hash.equals(files.get(name))) return null;
        try {
            byte[] bytes = readAll(folder.open(name));
            return hash.equals(sha256(bytes)) ? bytes : null;
        } catch (IOException unreadable) {
            return null;
        }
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
