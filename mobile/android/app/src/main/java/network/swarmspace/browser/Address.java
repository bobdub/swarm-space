package network.swarmspace.browser;

import android.net.Uri;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Which addresses are SWARM's own. The same rules as desktop/src/address.cjs. */
final class Address {

    static final String APP_ORIGIN = "https://swarm-space.lovable.app";

    /** Every address that serves the same app (OFFICIAL_HOSTS in src/lib/blockchain/networkIdentity.ts). */
    private static final List<String> APP_HOSTS = List.of("swarm-space.lovable.app", "swarm-space.network", "www.swarm-space.network");

    private static final Pattern LINK = Pattern.compile("https://\\S+");

    private Address() {}

    /** True for the one address whose storage holds the member's account. */
    static boolean isApp(Uri url) {
        String text = url.toString();
        return text.equals(APP_ORIGIN) || text.startsWith(APP_ORIGIN + "/") || text.startsWith(APP_ORIGIN + "?") || text.startsWith(APP_ORIGIN + "#");
    }

    /** The path of a SWARM page, whichever of our hosts the link names, or null when it leads elsewhere. */
    static String pathOf(Uri url) {
        if (url == null || !"https".equals(url.getScheme()) || url.getAuthority() == null) return null;
        // The authority, not the host: a port or a user name makes it another address.
        if (!APP_HOSTS.contains(url.getAuthority().toLowerCase(java.util.Locale.ROOT))) return null;
        String path = url.getEncodedPath() == null || url.getEncodedPath().isEmpty() ? "/" : url.getEncodedPath();
        String query = url.getEncodedQuery() == null ? "" : "?" + url.getEncodedQuery();
        String section = url.getEncodedFragment() == null ? "" : "#" + url.getEncodedFragment();
        return path + query + section;
    }

    /** The first SWARM link in shared text, as a path. */
    static String pathIn(CharSequence text) {
        if (text == null) return null;
        Matcher links = LINK.matcher(text);
        while (links.find()) {
            String path = pathOf(Uri.parse(links.group()));
            if (path != null) return path;
        }
        return null;
    }

    /** Links that may be handed to the system: the web, mail and phone, never other programs. */
    static boolean isSystemLink(Uri url) {
        return url.getScheme() != null && List.of("https", "http", "mailto", "tel").contains(url.getScheme());
    }
}
