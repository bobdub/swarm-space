package network.swarmspace.browser;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import com.getcapacitor.CapConfig;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONException;
import org.json.JSONObject;

/** Which address the account is kept under, and what is known about its move. The same rules as desktop/src/origin.cjs. */
final class Home {

    /** The site everyone can reach. Its name was the app's own address before version 1.6. */
    static final String HOSTED = "https://swarm-space.lovable.app";
    /**
     * The app's own address. It is no domain: names ending in "localhost" mean "this
     * device", so nobody can own one. Only the app itself answers it (Connection.java).
     */
    static final String OWN = "https://swarm.localhost";

    /** A move that failed is tried again after this long, or by another version of the app. */
    private static final long RETRY_MS = 24 * 60 * 60 * 1000L;

    private static volatile String origin = OWN;

    private final Context context;
    private final SharedPreferences notes;

    Home(Context context) {
        this.context = context;
        notes = context.getSharedPreferences("address", Context.MODE_PRIVATE);
    }

    /** Where this run of the app keeps the account. */
    static String origin() {
        return origin;
    }

    static String other() {
        return OWN.equals(origin) ? HOSTED : OWN;
    }

    static String host(String address) {
        return address.substring("https://".length());
    }

    /** Settles the address for this run. False when the account has to move first. */
    boolean settle() {
        if (!notes.contains("own") && !failedLately()) return false;
        origin = notes.getBoolean("own", false) ? OWN : HOSTED;
        return true;
    }

    private boolean failedLately() {
        return notes.getInt("failedVersion", 0) == version() && Math.abs(System.currentTimeMillis() - notes.getLong("failedAt", 0)) < RETRY_MS;
    }

    /** `copied`: the account is at the hosted address too. */
    void moved(boolean copied) {
        notes.edit().clear().putBoolean("own", true).putBoolean("copied", copied).commit();
    }

    void notMoved() {
        notes.edit().clear().putInt("failedVersion", version()).putLong("failedAt", System.currentTimeMillis()).commit();
    }

    /** Whether the other address still holds a copy of the account. */
    boolean hasOtherCopy() {
        return notes.getBoolean("copied", false);
    }

    void otherCopyIsGone() {
        notes.edit().putBoolean("copied", false).commit();
    }

    /** From the next start of the page on. */
    void switchCopy() {
        notes.edit().putBoolean("own", !OWN.equals(origin)).commit();
    }

    private int version() {
        try {
            return (int) context.getPackageManager().getPackageInfo(context.getPackageName(), 0).getLongVersionCode();
        } catch (PackageManager.NameNotFoundException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Capacitor's settings for the address in use. The file in the app names OWN. */
    CapConfig config() {
        if (OWN.equals(origin)) return CapConfig.loadDefault(context);
        File dir = new File(context.getCacheDir(), "hosted");
        try (InputStream in = context.getAssets().open("capacitor.config.json")) {
            JSONObject config = new JSONObject(new String(OfflineCopy.readAll(in), StandardCharsets.UTF_8));
            config.getJSONObject("server").put("url", origin).put("hostname", host(origin));
            Files.createDirectories(dir.toPath());
            Files.write(new File(dir, "capacitor.config.json").toPath(), config.toString().getBytes(StandardCharsets.UTF_8));
        } catch (IOException | JSONException broken) {
            throw new IllegalStateException(broken);
        }
        return CapConfig.loadFromFile(context, dir.getPath());
    }
}
