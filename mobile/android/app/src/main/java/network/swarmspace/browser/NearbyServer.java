package network.swarmspace.browser;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.java_websocket.WebSocket;
import org.java_websocket.drafts.Draft;
import org.java_websocket.drafts.Draft_6455;
import org.java_websocket.exceptions.InvalidDataException;
import org.java_websocket.framing.CloseFrame;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.handshake.ServerHandshakeBuilder;
import org.java_websocket.server.WebSocketServer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * A PeerJS signaling server for the app's own page, on the phone's loopback
 * address, by the rules of desktop/src/nearby/server.cjs. It passes messages for
 * anyone else to the Swarm Browsers it finds on the local network, and touches
 * that network only while a page is connected, which is only when no server on
 * the internet answers.
 */
final class NearbyServer implements NearbyNetwork.Host {

    static final int LARGEST_MESSAGE = 64 * 1024;
    private static final int MOST_PAGES = 32;
    /** How long a message waits for someone who is still being found. */
    private static final long HOLD_MS = 5_000;
    /** After the last page leaves, the local network is left alone again. */
    private static final long LINGER_MS = 30_000;
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,127}");
    static final Set<String> PASSED_ON = Set.of("OFFER", "ANSWER", "CANDIDATE", "LEAVE", "EXPIRE");

    /** Told when the local network is needed, and when no longer. */
    interface Radio {
        void turn(boolean on);
    }

    private static final class Page {
        final String id;
        final String token;

        Page(String id, String token) {
            this.id = id;
            this.token = token;
        }
    }

    private final String origin;
    private final Radio radio;
    /** Everything below happens on this one thread. */
    private final ScheduledExecutorService work = Executors.newSingleThreadScheduledExecutor();
    private final Map<String, WebSocket> pages = new HashMap<>();
    private final NearbyNetwork network;
    private final CountDownLatch listening = new CountDownLatch(1);
    private final Door door = new Door();
    private ScheduledFuture<?> leaving;

    NearbyServer(String origin, Radio radio, int port) {
        this.origin = origin;
        this.radio = radio;
        this.network = new NearbyNetwork(this, work, port);
    }

    /** The port, or 0 when there is none to be had. */
    int start() {
        door.start();
        try {
            return listening.await(2, TimeUnit.SECONDS) ? Math.max(door.getPort(), 0) : 0;
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            return 0;
        }
    }

    private void later(Runnable action) {
        try {
            work.execute(action);
        } catch (RejectedExecutionException closed) {
            // The app is going away.
        }
    }

    static Draft draft() {
        return new Draft_6455(List.of(), LARGEST_MESSAGE);
    }

    private static InetSocketAddress loopback() {
        try {
            return new InetSocketAddress(InetAddress.getByAddress(new byte[] { 127, 0, 0, 1 }), 0);
        } catch (java.net.UnknownHostException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private final class Door extends WebSocketServer {

        Door() {
            super(loopback(), 1, List.of(draft()));
            setDaemon(true);
            setConnectionLostTimeout(30);
        }

        @Override
        public ServerHandshakeBuilder onWebsocketHandshakeReceivedAsServer(WebSocket socket, Draft draft, ClientHandshake request) throws InvalidDataException {
            // Any app or website could try this address; only SWARM's own page may use it.
            if (!origin.equals(request.getFieldValue("Origin"))) throw new InvalidDataException(CloseFrame.POLICY_VALIDATION, "Not accepted");
            return super.onWebsocketHandshakeReceivedAsServer(socket, draft, request);
        }

        @Override
        public void onStart() {
            listening.countDown();
        }

        @Override
        public void onOpen(WebSocket socket, ClientHandshake request) {
            later(() -> welcome(socket, request.getResourceDescriptor()));
        }

        @Override
        public void onMessage(WebSocket socket, String text) {
            later(() -> pass(socket, text));
        }

        @Override
        public void onMessage(WebSocket socket, ByteBuffer bytes) {}

        @Override
        public void onClose(WebSocket socket, int code, String reason, boolean remote) {
            later(() -> leave(socket));
        }

        @Override
        public void onError(WebSocket socket, Exception error) {
            if (socket == null) listening.countDown();
        }
    }

    private static String parameter(String resource, String name) {
        String query = URI.create(resource).getQuery();
        if (query != null) {
            for (String part : query.split("&")) if (part.startsWith(name + "=")) return part.substring(name.length() + 1);
        }
        return "";
    }

    private void welcome(WebSocket socket, String resource) {
        String id;
        String token;
        try {
            id = parameter(resource, "id");
            token = parameter(resource, "token");
        } catch (IllegalArgumentException malformed) {
            socket.close();
            return;
        }
        if (!ID.matcher(id).matches() || pages.size() >= MOST_PAGES) {
            refuse(socket, "ERROR", "Not accepted");
            return;
        }
        WebSocket before = pages.get(id);
        // The same page coming back replaces its own old socket.
        if (before != null ? !token.equals(before.<Page>getAttachment().token) : network.has(id)) {
            refuse(socket, "ID-TAKEN", "ID is taken");
            return;
        }
        socket.setAttachment(new Page(id, token));
        pages.put(id, socket);
        if (before != null) before.close();
        if (leaving != null) leaving.cancel(false);
        leaving = null;
        if (!network.isRunning()) radio.turn(true);
        network.start();
        network.tellIds();
        say(socket, "{\"type\":\"OPEN\"}");
    }

    private static void refuse(WebSocket socket, String type, String why) {
        say(socket, "{\"type\":\"" + type + "\",\"payload\":{\"msg\":\"" + why + "\"}}");
        socket.close();
    }

    static void say(WebSocket socket, String text) {
        if (socket.isOpen()) socket.send(text);
    }

    private void leave(WebSocket socket) {
        Page page = socket.getAttachment();
        if (page == null || pages.get(page.id) != socket) return;
        pages.remove(page.id);
        network.tellIds();
        if (pages.isEmpty()) {
            leaving = work.schedule(() -> {
                network.stop();
                radio.turn(false);
            }, LINGER_MS, TimeUnit.MILLISECONDS);
        }
    }

    private void pass(WebSocket socket, String text) {
        Page page = socket.getAttachment();
        if (page == null) return;
        try {
            JSONObject said = new JSONObject(text);
            if (!PASSED_ON.contains(said.optString("type")) || !(said.opt("dst") instanceof String)) return;
            JSONObject message = message(said.getString("type"), page.id, said.getString("dst")).put("payload", said.opt("payload"));
            if (deliver(message) || network.send(message) || !"OFFER".equals(said.getString("type"))) return;
            // Somebody new on the network is heard of within seconds.
            work.schedule(() -> {
                if (deliver(message) || network.send(message)) return;
                try {
                    deliver(message("EXPIRE", message.optString("dst"), page.id));
                } catch (JSONException impossible) {
                    throw new IllegalStateException(impossible);
                }
            }, HOLD_MS, TimeUnit.MILLISECONDS);
        } catch (JSONException notOurs) {
            // PeerJS never sends this.
        }
    }

    static JSONObject message(String type, String src, String dst) throws JSONException {
        return new JSONObject().put("type", type).put("src", src).put("dst", dst);
    }

    /** To a page of this phone. */
    @Override
    public boolean deliver(JSONObject message) {
        WebSocket socket = pages.get(message.optString("dst"));
        if (socket == null) return false;
        say(socket, message.toString());
        return true;
    }

    @Override
    public List<String> ids() {
        return new ArrayList<>(pages.keySet());
    }

    /** Another device holds this id by right: PeerJS ids are one of a kind. */
    @Override
    public void taken(String id) {
        WebSocket socket = pages.get(id);
        if (socket != null) socket.close();
    }

    void stop() {
        later(() -> {
            if (network.isRunning()) radio.turn(false);
            network.stop();
            work.shutdownNow();
        });
        new Thread(() -> {
            try {
                door.stop(500);
            } catch (InterruptedException enough) {
                Thread.currentThread().interrupt();
            }
        }).start();
    }
}
