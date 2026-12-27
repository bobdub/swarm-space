package network.swarmspace.browser;

import android.net.Uri;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Reads and shows addresses, and knows which are SWARM's own. The same rules as desktop/src/address.cjs. */
final class Address {

    /** The app's page that the + button opens, as in desktop/src/address.cjs. */
    static final String NEW_TAB = "/new-tab";

    /** Links to any of these are pages of the app (OFFICIAL_HOSTS in src/lib/blockchain/networkIdentity.ts). */
    private static final List<String> APP_HOSTS = List.of("swarm-space.lovable.app", "swarm.localhost");

    private static final Pattern LINK = Pattern.compile("(?:https|swarm)://\\S+", Pattern.CASE_INSENSITIVE);

    private static final Pattern HOME = Pattern.compile("home(?:/(.*))?", Pattern.CASE_INSENSITIVE);
    /** A member's site, `garden` or `garden~ab12`, or a page of it, `garden/about`. */
    private static final Pattern SITE = Pattern.compile("([a-z0-9][a-z0-9~-]*(?:/[a-z0-9-]+)?)/?", Pattern.CASE_INSENSITIVE);
    private static final Pattern WEB = Pattern.compile("[^\\s/]+\\.[a-z]{2,}(?:[/:?#].*)?", Pattern.CASE_INSENSITIVE);
    /** A colon with something straight after it is a link of a kind not opened here. */
    private static final Pattern OTHER_KIND = Pattern.compile("[a-z][a-z0-9+.-]*:\\S.*|[./\\\\].*", Pattern.CASE_INSENSITIVE);
    private static final Pattern SITE_PATH = Pattern.compile("/sites/([^/]+|(?!edit/)[^/]+/[^/]+)");

    /** Pages that are not places to come back to, or whose address is an invitation. */
    private static final Pattern NOT_KEPT = Pattern.compile("/(?:new-tab|auth|recover|hotbox)(?:/.*)?");

    /** Links that exist to start another app, such as a wallet. */
    private static final Pattern APP_LINK = Pattern.compile("(?:.+\\.)?(?:app|page)\\.link", Pattern.CASE_INSENSITIVE);

    /** What to do with a typed address: open a page of the app, or a website. One of the two is null. */
    record Target(String path, Uri external) {}

    private Address() {}

    /** True for the one address whose storage holds the member's account. */
    static boolean isApp(Uri url) {
        return Home.origin().substring("https://".length()).equals(url.getAuthority()) && "https".equals(url.getScheme());
    }

    /** The path of a SWARM page, whichever of our hosts the link names, or null when it leads elsewhere. */
    static String pathOf(Uri url) {
        if (url == null || !"https".equals(url.getScheme()) || url.getAuthority() == null) return null;
        // The authority, not the host: a port or a user name makes it another address.
        if (!APP_HOSTS.contains(url.getAuthority().toLowerCase(Locale.ROOT))) return null;
        String path = url.getEncodedPath() == null || url.getEncodedPath().isEmpty() ? "/" : url.getEncodedPath();
        String query = url.getEncodedQuery() == null ? "" : "?" + url.getEncodedQuery();
        String section = url.getEncodedFragment() == null ? "" : "#" + url.getEncodedFragment();
        return path + query + section;
    }

    /** The page of SWARM a link from another app leads to, https or swarm://, or null. The same as linkPath in desktop/src/links.cjs. */
    static String linkPath(Uri url) {
        if (url == null || !"swarm".equalsIgnoreCase(url.getScheme())) return pathOf(url);
        String link = url.toString();
        Target target = LINK.matcher(link).matches() ? read(link) : null;
        return target == null ? null : target.path();
    }

    /** True for a website's address, as tabs, bookmarks and history hold it. Pages of the app are held as paths. */
    static boolean isWeb(String place) {
        Uri url = Uri.parse(place);
        String host = url.getHost();
        return "https".equals(url.getScheme()) && host != null && !host.isEmpty() && url.getUserInfo() == null && pathOf(url) == null;
    }

    /** Websites that this app shows itself. The rest is for other apps. */
    static boolean opensHere(Uri url) {
        return url.getHost() != null && ("https".equals(url.getScheme()) || "http".equals(url.getScheme())) && !APP_LINK.matcher(url.getHost()).matches();
    }

    /** The same page over an encrypted line, the only kind the app opens. */
    static Uri secure(Uri url) {
        if (!"http".equals(url.getScheme())) return url;
        String authority = url.getEncodedAuthority();
        return url.buildUpon().scheme("https").encodedAuthority(authority == null ? "" : authority.replaceFirst(":80$", "")).build();
    }

    /** The first SWARM link in shared text, as a path. */
    static String pathIn(CharSequence text) {
        if (text == null) return null;
        Matcher links = LINK.matcher(text);
        while (links.find()) {
            Target target = read(links.group());
            String path = target == null ? null : target.path();
            if (path != null) return path;
        }
        return null;
    }

    /**
     * What the address bar should do with what was typed, or null when it means nothing.
     * `home/wallet` is a page of SWARM; `garden` or `swarm://garden` is a member's site,
     * which the app shows under /sites/. Words that are no address look for members' sites.
     */
    static Target read(String typed) {
        String text = typed.trim();
        if (text.isEmpty()) return null;
        if (text.regionMatches(true, 0, "https://", 0, 8) || text.regionMatches(true, 0, "http://", 0, 7)) return web(text);

        String address = text.replaceFirst("(?i)^swarm:/*", "");
        Matcher home = HOME.matcher(address);
        if (home.matches()) return new Target("/" + (home.group(1) == null ? "" : home.group(1)), null);
        Matcher site = SITE.matcher(address);
        if (site.matches()) return new Target("/sites/" + site.group(1).toLowerCase(Locale.ROOT), null);
        if (WEB.matcher(address).matches()) return web("https://" + address);
        if (OTHER_KIND.matcher(text).matches()) return null;
        return new Target("/sites?q=" + Uri.encode(text), null);
    }

    private static Target web(String link) {
        Uri url = Uri.parse(link.replace(" ", "%20")).normalizeScheme();
        String path = pathOf(url);
        if (path != null) return new Target(path, null);
        String host = url.getHost();
        return host == null || host.isEmpty() || host.contains(" ") ? null : new Target(null, url);
    }

    /** What a list shows as the address of a page of the app or a website. */
    static String showPlace(String place) {
        return place.startsWith("/") ? show(Home.origin() + place) : place;
    }

    /** The other way round: what the address bar shows for a page of the app. */
    static String show(String link) {
        Uri url = link == null ? null : Uri.parse(link);
        String page = pathOf(url);
        if (page == null) return "";
        Matcher site = SITE_PATH.matcher(url.getEncodedPath() == null ? "" : url.getEncodedPath());
        if (site.matches()) return "swarm://" + site.group(1);
        return page.equals("/") ? "swarm://home" : "swarm://home" + page;
    }

    /**
     * A page's path as bookmarks, history and saved tabs keep it, or null when they don't.
     * The part after # is left out: some of our links carry a key there.
     */
    static String keepable(String appPath) {
        if (isWeb(appPath)) return appPath.split("#", 2)[0];
        String page = pathOf(Uri.parse(Home.origin() + appPath));
        if (page == null || NOT_KEPT.matcher(page.split("[?#]", 2)[0]).matches()) return null;
        return page.split("#", 2)[0];
    }

    /** A short name for a page. Every page of the app has the same title, so it comes from the address. */
    static String title(String appPath) {
        if (!appPath.startsWith("/")) {
            String host = Uri.parse(appPath).getHost();
            return host == null ? "Website" : host.replaceFirst("^www\\.", "");
        }
        Uri url = Uri.parse(Home.origin() + appPath);
        List<String> words = url.getPathSegments();
        String first = words.isEmpty() ? "home" : words.get(0);
        String second = words.size() > 1 ? words.get(1) : null;
        String third = words.size() > 2 ? words.get(2) : null;
        if (first.equals("sites")) {
            String search = url.getQueryParameter("q");
            if (second == null && search != null && !search.isEmpty()) return "Search: " + search;
            if ("edit".equals(second)) return third == null ? "Edit a page" : "Edit " + third.replaceFirst("~.*", "");
            if (second != null) return second.replaceFirst("~.*", "") + (third == null ? "" : "/" + third);
        }
        if (first.equals("u") && second != null) return "@" + second;
        if (first.equals("meetings") && second != null) return "Meeting: " + second;
        return first.substring(0, 1).toUpperCase(Locale.ROOT) + first.substring(1).replace('-', ' ');
    }

    /** Links that may be handed to the system: the web, mail and phone, never other programs. */
    static boolean isSystemLink(Uri url) {
        return url.getScheme() != null && List.of("https", "http", "mailto", "tel").contains(url.getScheme());
    }
}
