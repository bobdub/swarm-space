package network.swarmspace.browser;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.java_websocket.WebSocket;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.drafts.Draft;
import org.java_websocket.exceptions.InvalidDataException;
import org.java_websocket.framing.CloseFrame;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.handshake.ServerHandshake;
import org.java_websocket.handshake.ServerHandshakeBuilder;
import org.java_websocket.server.WebSocketServer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The other Swarm Browsers on this network, by the rules of
 * desktop/src/nearby/network.cjs: phones and computers find each other, so the
 * call, the address and the messages must stay equal there. What arrives is
 * trusted no more than a public server's word.
 */
final class NearbyNetwork {

    static final int PORT = 48387;
    private static final byte[] GROUP = { (byte) 239, (byte) 255, 83, 87 };
    private static final long CALL_MS = 4_000;
    private static final int MOST_DEVICES = 32;
    private static final int MOST_IDS = 64;
    private static final Pattern NODE = Pattern.compile("[0-9a-f]{32}");

    /** This phone's own side. */
    interface Host {
        List<String> ids();
        boolean deliver(JSONObject message);
        void taken(String id);
    }

    /** What is known of the device at the other end of a link. */
    private static final class Device {
        String node;
        Set<String> ids = Set.of();
    }

    private final Host host;
    private final ScheduledExecutorService work;
    private final int port;
    private final String node;
    private final Map<String, WebSocket> links = new HashMap<>();
    private final Set<String> dialing = new HashSet<>();
    private Door door;
    private MulticastSocket radio;
    private ScheduledFuture<?> calling;

    /** `work` is the one thread on which everything here happens. */
    NearbyNetwork(Host host, ScheduledExecutorService work, int port) {
        this.host = host;
        this.work = work;
        this.port = port;
        byte[] random = new byte[16];
        new SecureRandom().nextBytes(random);
        StringBuilder hex = new StringBuilder();
        for (byte each : random) hex.append(String.format(java.util.Locale.ROOT, "%02x", each));
        this.node = hex.toString();
    }

    private void later(Runnable action) {
        try {
            work.execute(action);
        } catch (RejectedExecutionException closed) {
            // The app is going away.
        }
    }

    boolean isRunning() {
        return door != null;
    }

    void start() {
        if (door != null) return;
        door = new Door();
        door.start();
        calling = work.scheduleWithFixedDelay(this::call, 200, CALL_MS, TimeUnit.MILLISECONDS);
    }

    void stop() {
        if (door == null) return;
        calling.cancel(false);
        if (radio != null) radio.close();
        radio = null;
        for (WebSocket link : links.values()) link.close();
        links.clear();
        dialing.clear();
        Door closing = door;
        door = null;
        new Thread(() -> {
            try {
                closing.stop(500);
            } catch (InterruptedException enough) {
                Thread.currentThread().interrupt();
            }
        }).start();
    }

    /** Whether an address is on one of the networks this phone is on itself. */
    static boolean isOnOwnNetwork(InetAddress address) {
        if (!(address instanceof Inet4Address)) return false;
        try {
            for (NetworkInterface each : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                for (InterfaceAddress own : each.getInterfaceAddresses()) {
                    if (!(own.getAddress() instanceof Inet4Address)) continue;
                    int shift = 32 - own.getNetworkPrefixLength();
                    if (shift < 32 && number(address) >>> shift == number(own.getAddress()) >>> shift) return true;
                }
            }
        } catch (IOException noNetwork) {
            return false;
        }
        return false;
    }

    private static int number(InetAddress address) {
        return ByteBuffer.wrap(address.getAddress()).getInt();
    }

    /** On every network the phone is on, which may have changed since the last call. */
    private void call() {
        if (door == null || door.getPort() <= 0) return;
        try {
            if (radio == null) listen();
            byte[] text = new JSONObject().put("swarm", 1).put("node", node).put("port", door.getPort()).toString().getBytes(StandardCharsets.UTF_8);
            InetSocketAddress group = new InetSocketAddress(InetAddress.getByAddress(GROUP), port);
            for (NetworkInterface each : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!each.isUp() || each.getInterfaceAddresses().stream().noneMatch((own) -> own.getAddress() instanceof Inet4Address)) continue;
                try {
                    radio.joinGroup(group, each);
                } catch (IOException joinedBefore) {
                    // Or it can't: then sending fails too.
                }
                try {
                    radio.setNetworkInterface(each);
                    radio.send(new DatagramPacket(text, text.length, group));
                } catch (IOException notNow) {
                    // No permission yet, or a network that is going away.
                }
            }
        } catch (IOException | JSONException notNow) {
            // The next call tries again.
        }
    }

    private void listen() throws IOException {
        MulticastSocket socket = new MulticastSocket(null);
        socket.setReuseAddress(true);
        socket.bind(new InetSocketAddress(port));
        radio = socket;
        Thread ears = new Thread(() -> {
            byte[] buffer = new byte[1024];
            while (!socket.isClosed()) {
                DatagramPacket heard = new DatagramPacket(buffer, buffer.length);
                try {
                    socket.receive(heard);
                } catch (IOException closed) {
                    break;
                }
                String text = new String(heard.getData(), 0, heard.getLength(), StandardCharsets.UTF_8);
                later(() -> hear(text, heard.getAddress()));
            }
            // Start again with the next call, unless this was the end.
            later(() -> {
                if (radio == socket) radio = null;
                socket.close();
            });
        });
        ears.setDaemon(true);
        ears.start();
    }

    private void hear(String text, InetAddress address) {
        if (door == null) return;
        try {
            JSONObject heard = new JSONObject(text);
            String other = heard.optString("node");
            int at = heard.optInt("port");
            if (heard.optInt("swarm") != 1 || !NODE.matcher(other).matches() || at < 1 || at > 65535) return;
            if (other.compareTo(node) <= 0 || links.containsKey(other) || dialing.contains(other)) return;
            if (links.size() + dialing.size() >= MOST_DEVICES || !isOnOwnNetwork(address)) return;
            dialing.add(other);
            new Dial(URI.create("ws://" + address.getHostAddress() + ":" + at + "/"), other).connect();
        } catch (JSONException notOurs) {
            // Something else uses this address.
        }
    }

    private final class Dial extends WebSocketClient {

        private final String other;

        Dial(URI address, String other) {
            super(address, NearbyServer.draft(), null, (int) CALL_MS);
            this.other = other;
            setDaemon(true);
        }

        @Override
        public void onOpen(ServerHandshake answer) {
            later(() -> join(this));
        }

        @Override
        public void onMessage(String text) {
            later(() -> listenTo(this, text));
        }

        @Override
        public void onClose(int code, String reason, boolean remote) {
            later(() -> {
                dialing.remove(other);
                part(this);
            });
        }

        @Override
        public void onError(Exception error) {}
    }

    private final class Door extends WebSocketServer {

        Door() {
            super(new InetSocketAddress(0), 1, List.of(NearbyServer.draft()));
            setDaemon(true);
        }

        @Override
        public ServerHandshakeBuilder onWebsocketHandshakeReceivedAsServer(WebSocket socket, Draft draft, ClientHandshake request) throws InvalidDataException {
            // Browsers always name their origin; Swarm Browser never does here.
            InetSocketAddress from = socket.getRemoteSocketAddress();
            if (!request.getFieldValue("Origin").isEmpty() || from == null || !isOnOwnNetwork(from.getAddress())) {
                throw new InvalidDataException(CloseFrame.POLICY_VALIDATION, "Not accepted");
            }
            return super.onWebsocketHandshakeReceivedAsServer(socket, draft, request);
        }

        @Override
        public void onStart() {}

        @Override
        public void onOpen(WebSocket socket, ClientHandshake request) {
            later(() -> join(socket));
        }

        @Override
        public void onMessage(WebSocket socket, String text) {
            later(() -> listenTo(socket, text));
        }

        @Override
        public void onClose(WebSocket socket, int code, String reason, boolean remote) {
            later(() -> part(socket));
        }

        @Override
        public void onError(WebSocket socket, Exception error) {}
    }

    private void join(WebSocket socket) {
        if (door == null) {
            socket.close();
            return;
        }
        Device device = new Device();
        socket.setAttachment(device);
        // Whoever joins must say who they are soon.
        work.schedule(() -> {
            if (device.node == null) socket.close();
        }, CALL_MS * 2, TimeUnit.MILLISECONDS);
        try {
            NearbyServer.say(socket, new JSONObject().put("node", node).put("ids", new JSONArray(host.ids())).toString());
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private void part(WebSocket socket) {
        Device device = socket.getAttachment();
        if (device != null && device.node != null) links.remove(device.node, socket);
    }

    private void listenTo(WebSocket socket, String text) {
        Device device = socket.getAttachment();
        if (device == null || door == null) return;
        try {
            JSONObject said = new JSONObject(text);
            if (device.node == null) {
                String other = said.optString("node");
                if (!NODE.matcher(other).matches() || other.equals(node) || links.containsKey(other) || links.size() >= MOST_DEVICES) {
                    socket.close();
                    return;
                }
                device.node = other;
                links.put(other, socket);
                dialing.remove(other);
                // Whoever was let in here since our greeting was told to nobody on this link.
                NearbyServer.say(socket, new JSONObject().put("ids", new JSONArray(host.ids())).toString());
            }
            JSONArray ids = said.optJSONArray("ids");
            if (ids != null) learn(device, ids);
            JSONObject message = said.optJSONObject("message");
            // A device speaks only for its own peers.
            if (message != null && NearbyServer.PASSED_ON.contains(message.optString("type")) && device.ids.contains(message.optString("src"))) {
                host.deliver(NearbyServer.message(message.getString("type"), message.getString("src"), message.optString("dst")).put("payload", message.opt("payload")));
            }
        } catch (JSONException notOurs) {
            socket.close();
        }
    }

    private void learn(Device device, JSONArray ids) {
        Set<String> theirs = new HashSet<>();
        for (int i = 0; i < Math.min(ids.length(), MOST_IDS); i++) {
            String id = ids.optString(i);
            if (!id.isEmpty() && id.length() <= 128) theirs.add(id);
        }
        device.ids = theirs;
        // Two devices took the same id before they met: the lower node keeps it.
        if (device.node.compareTo(node) < 0) for (String id : host.ids()) if (theirs.contains(id)) host.taken(id);
    }

    void tellIds() {
        for (WebSocket link : links.values()) {
            try {
                NearbyServer.say(link, new JSONObject().put("ids", new JSONArray(host.ids())).toString());
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        }
    }

    private WebSocket holderOf(String id) {
        for (WebSocket link : links.values()) if (link.<Device>getAttachment().ids.contains(id)) return link;
        return null;
    }

    boolean has(String id) {
        return holderOf(id) != null;
    }

    /** False when no device here has that peer. */
    boolean send(JSONObject message) {
        WebSocket link = holderOf(message.optString("dst"));
        if (link == null) return false;
        try {
            NearbyServer.say(link, new JSONObject().put("message", message).toString());
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        return true;
    }
}
