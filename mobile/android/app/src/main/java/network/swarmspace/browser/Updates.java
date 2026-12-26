package network.swarmspace.browser;

import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.Set;
import java.util.zip.GZIPInputStream;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Where new releases of the site come from: a GitHub release, filled by
 * .github/workflows/app-release.yml. The same rules as desktop/src/updates.cjs.
 */
final class Updates {

    static final String ADDRESS = "https://github.com/bobdub/swarm-space/releases/download/swarm-site";
    private static final String SIGNED_LIST = "swarm-site.json";
    private static final int LARGEST_FILE = 64 * 1024 * 1024;

    /**
     * The public half of the key in the secret ANDROID_SIGNING_KEY. An update that
     * it did not sign is never saved, whoever serves it. Keep it equal to updates.cjs.
     */
    static final String PUBLIC_KEY =
        "MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAzKPspm/5YAl639NMhgk9" +
        "cH4xfWRQ+9KbHG9RcxtYEqx+W7+LczKPnCoItmL9t5oK0WxxZjX7lyVHph38KTbi" +
        "Z8f83nDOV6x49wniRNo5rvbFLIN6RNnyfPx9hONVspPMRvtMXmYNwV/F0rY7+U1n" +
        "KXbJegzzy9uQ/Aay/oV+hv+nFXqXyYftw/I9jX41H/yW/K0a/wakvlIuMKjWZQ77" +
        "C57eHN+mr5kAmR9MDcZd4G/wBJVBuDFSYdg+qf1dALV1YBVfoVHoofikO5IvTviT" +
        "w0V/l13FqQXUBQbDlQuD0D6AUqvXhOjaszKW8dgTt0dGb96LkCQhSfds6mEIVHae" +
        "B8G2o9B8CkceaLy/hDXGfYG2SltOcdkbFvF7LChpAuhUKiggZJhE+EwgxR4EBSmG" +
        "F7VWNzc2sRXNX0a+BQM1LtFUYLSlntWKQHwv61oHKhjAurg8YsgiaKeGqE5/ejG1" +
        "jYmrJ4/JhpzHLgW3O+PTDbk6SkUdwTCPU10b9UV1MQ8NAgMBAAE=";

    /** Opens one of the published files. */
    interface Source {
        InputStream open(String name) throws IOException;
    }

    interface Taker {
        void take(String name, byte[] bytes) throws IOException;
    }

    private final Source source;
    private final String publicKey;

    Updates(Source source, String publicKey) {
        this.source = source;
        this.publicKey = publicKey;
    }

    /** The newest release's file list, as signed text. */
    String list() throws IOException {
        return signed(SIGNED_LIST);
    }

    /** The text of a signed list. Throws when it isn't ours. */
    String signed(String name) throws IOException {
        try {
            JSONObject sealed = new JSONObject(new String(OfflineCopy.readAll(source.open(name)), StandardCharsets.UTF_8));
            String list = sealed.getString("list");
            Signature check = Signature.getInstance("SHA256withRSA");
            check.initVerify(KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(publicKey))));
            check.update(list.getBytes(StandardCharsets.UTF_8));
            if (!check.verify(Base64.getDecoder().decode(sealed.getString("signature")))) throw new IOException("The update is not signed by Swarm Space");
            return list;
        } catch (JSONException | GeneralSecurityException | IllegalArgumentException error) {
            throw new IOException("The update is not signed by Swarm Space", error);
        }
    }

    private static boolean isMedia(String name) {
        return name.startsWith("raven/") || name.startsWith("sounds/");
    }

    /** Hands over the files of a release that `names` are in, and maybe others beside them. */
    void files(int release, Set<String> names, Taker taker) throws IOException {
        if (names.stream().anyMatch((name) -> !isMedia(name))) readPack("app-" + release + ".pack", taker);
        if (names.stream().anyMatch(Updates::isMedia)) readPack("media-" + release + ".pack", taker);
    }

    private void readPack(String pack, Taker taker) throws IOException {
        try (DataInputStream in = new DataInputStream(new BufferedInputStream(new GZIPInputStream(source.open(pack))))) {
            for (int first = in.read(); first >= 0; first = in.read()) {
                int length = first << 24 | in.readUnsignedByte() << 16 | in.readUnsignedShort();
                String name = new String(read(in, length), StandardCharsets.UTF_8);
                taker.take(name, read(in, in.readInt()));
            }
        }
    }

    private static byte[] read(DataInputStream in, int length) throws IOException {
        if (length < 0 || length > LARGEST_FILE) throw new EOFException("The update is damaged");
        byte[] bytes = new byte[length];
        in.readFully(bytes);
        return bytes;
    }
}
