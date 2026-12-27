package network.swarmspace.browser;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.IntentSender;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps the app itself up to date, as desktop/src/appUpdate.cjs does on a computer; the
 * site inside it has its own way (Connection.java). A new version is fetched in the
 * background, and installed when the member says so, because that ends the app. Android asks
 * them once more the first time, and until version 12 every time.
 */
final class AppUpdate {

    private static final String TAG = "SwarmUpdate";
    /** Where the app itself is published (.github/workflows/android.yml). */
    private static final String DOWNLOADS = "https://github.com/bobdub/swarm-space/releases/download/swarm-browser";
    private static final String SIGNED_LIST = "swarm-browser-android.json";
    static final String APK = "Swarm-Browser.apk";
    /** On mobile data it is looked for at most this often. */
    private static final long METERED_MS = 24 * 60 * 60 * 1000L;

    /** What a signed list names. */
    record Newest(String version, String hash) {}

    private final MainActivity activity;
    private final File apk;
    private final SharedPreferences notes;
    private final ExecutorService background = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private final String action;
    /** The version that waits to be installed, once there is one. */
    private volatile Newest ready;
    /** The member is in Android's settings, to let this app install its own new version. */
    private boolean asking;
    /** The member asked for the newest version and waits for it. */
    private boolean wanted;

    private final BroadcastReceiver answer = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent question = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent.class);
                if (question != null) activity.startActivity(question);
            } else if (status != PackageInstaller.STATUS_SUCCESS && status != PackageInstaller.STATUS_FAILURE_ABORTED) {
                Log.w(TAG, "Not installed: " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
                byHand();
            }
        }
    };

    AppUpdate(MainActivity activity) {
        this.activity = activity;
        apk = new File(activity.getCacheDir(), "update/" + APK);
        notes = activity.getSharedPreferences("update", Context.MODE_PRIVATE);
        action = activity.getPackageName() + ".UPDATE";
        ContextCompat.registerReceiver(activity, answer, new IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    static String versionOf(Context context) {
        try {
            return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Versions are three numbers. */
    static boolean isNewer(String version, String than) {
        String[] a = version.split("\\.");
        String[] b = than.split("\\.");
        for (int i = 0; i < 3; i++) {
            int order = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (order != 0) return order > 0;
        }
        return false;
    }

    /** What the text of a signed list offers an app of this version, or null. Throws when it is a list of something else. */
    static Newest read(String text, String version) throws IOException {
        try {
            JSONObject list = new JSONObject(text);
            Newest named = new Newest(list.getString("version"), list.getJSONObject("files").getString(APK));
            if (!"android".equals(list.getString("app")) || !named.version.matches("\\d{1,4}\\.\\d{1,4}\\.\\d{1,8}") || !named.hash.matches("[0-9a-f]{64}")) {
                throw new IOException("Not a list of this app");
            }
            return isNewer(named.version, version) ? named : null;
        } catch (JSONException error) {
            throw new IOException("Not a list of this app", error);
        }
    }

    String version() {
        Newest newest = ready;
        return newest == null ? null : newest.version;
    }

    /** Looks for a newer version and fetches it, in the background. Once one is ready it looks no further. */
    void look() {
        if (ready == null && !isCostly()) find();
    }

    /** The member asked for the newest version: fetches it unless that was done already, on any network, and goes on with it. */
    void get() {
        if (ready != null) {
            ask();
            return;
        }
        wanted = true;
        activity.bar.say(R.string.update_getting);
        find();
    }

    private void find() {
        if (!busy.compareAndSet(false, true)) return;
        background.execute(() -> {
            boolean failed = false;
            try {
                Newest newest = read(new Updates((name) -> Connection.download(DOWNLOADS + "/" + name), Updates.PUBLIC_KEY).signed(SIGNED_LIST), versionOf(activity));
                notes.edit().putLong("looked", System.currentTimeMillis()).apply();
                if (newest == null) apk.delete();
                else {
                    if (!newest.hash.equals(hashOf(apk))) fetch(newest);
                    offer(newest);
                }
            } catch (IOException | RuntimeException error) {
                Log.w(TAG, "No new version was fetched", error);
                failed = true;
            } finally {
                busy.set(false);
            }
            boolean nothing = failed;
            activity.runOnUiThread(() -> found(nothing));
        });
    }

    private void found(boolean failed) {
        if (!wanted || activity.isDestroyed()) return;
        wanted = false;
        if (ready != null) ask();
        else if (failed) byHand();
        else activity.bar.say(R.string.update_none);
    }

    /** Not private for the tests. */
    void offer(Newest newest) {
        ready = newest;
        activity.runOnUiThread(() -> activity.bar.showUpdate(newest.version));
    }

    private void fetch(Newest newest) throws IOException {
        File dir = apk.getParentFile();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("There is no room for the new version");
        File part = new File(dir, APK + ".part");
        try {
            try (InputStream in = Connection.download(DOWNLOADS + "/" + APK); OutputStream out = new FileOutputStream(part)) {
                copy(in, out);
            }
            if (!newest.hash.equals(hashOf(part))) throw new IOException(APK + " is not the file in the list");
            if (!part.renameTo(apk)) throw new IOException("The new version could not be kept");
        } finally {
            part.delete();
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] some = new byte[64 * 1024];
        for (int length = in.read(some); length >= 0; length = in.read(some)) out.write(some, 0, length);
    }

    /** Null when there is no such file. */
    private static String hashOf(File file) throws IOException {
        if (!file.isFile()) return null;
        try (DigestInputStream in = new DigestInputStream(new BufferedInputStream(new FileInputStream(file)), MessageDigest.getInstance("SHA-256"))) {
            byte[] some = new byte[64 * 1024];
            while (in.read(some) >= 0) { /* only the hash is wanted */ }
            StringBuilder hex = new StringBuilder();
            for (byte each : in.getMessageDigest().digest()) hex.append(String.format("%02x", each));
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private boolean isCostly() {
        ConnectivityManager network = activity.getSystemService(ConnectivityManager.class);
        return network.isActiveNetworkMetered() && Math.abs(System.currentTimeMillis() - notes.getLong("looked", 0)) < METERED_MS;
    }

    /** The member pressed the button. */
    void ask() {
        Newest newest = ready;
        if (newest == null) return;
        new AlertDialog.Builder(activity)
            .setTitle(activity.getString(R.string.update_question, newest.version))
            .setMessage(R.string.update_about)
            .setPositiveButton(R.string.update_now, (dialog, which) -> allowed(newest))
            .setNegativeButton(R.string.update_later, null)
            .show();
    }

    /** Android lets an app install its own new version only once the member has allowed it in the settings. */
    private void allowed(Newest newest) {
        if (activity.getPackageManager().canRequestPackageInstalls()) {
            install(newest);
            return;
        }
        asking = true;
        activity.bar.say(R.string.update_allow);
        activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName())));
    }

    /** Back from the settings, perhaps. */
    void resumed() {
        if (!asking) return;
        asking = false;
        Newest newest = ready;
        if (newest != null && activity.getPackageManager().canRequestPackageInstalls()) install(newest);
    }

    private void install(Newest newest) {
        background.execute(() -> {
            try {
                // The file has been lying there since.
                if (!newest.hash.equals(hashOf(apk))) throw new IOException("The new version is damaged");
                install(apk);
            } catch (IOException | RuntimeException error) {
                Log.w(TAG, "Not installed", error);
                activity.runOnUiThread(this::byHand);
            }
        });
    }

    /** Hands the file to Android, which ends the app when it replaces it. Not private for the tests. */
    void install(File file) throws IOException {
        PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(activity.getPackageName());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(file); OutputStream out = session.openWrite(APK, 0, file.length())) {
                copy(in, out);
                session.fsync(out);
            }
            // Android writes its answer into the intent, so it has to stay changeable.
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            IntentSender sender = PendingIntent.getBroadcast(activity, id, new Intent(action).setPackage(activity.getPackageName()), flags).getIntentSender();
            session.commit(sender);
        } catch (IOException | RuntimeException error) {
            installer.abandonSession(id);
            throw error;
        }
    }

    private void byHand() {
        activity.bar.say(R.string.update_by_hand);
        activity.tabs.open("/download");
    }

    void close() {
        activity.unregisterReceiver(answer);
        background.shutdownNow();
    }
}
