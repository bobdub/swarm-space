package network.swarmspace.browser;

import android.Manifest;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiManager;
import android.os.Build;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

/** What Android wants before NearbyNetwork can hear anyone: the member's yes, and a Wi-Fi chip that listens. */
final class LocalNetwork implements NearbyServer.Radio {

    private static final int REQUEST = 4838;

    private final MainActivity activity;
    private final WifiManager.MulticastLock lock;
    private boolean asked;

    LocalNetwork(MainActivity activity) {
        this.activity = activity;
        lock = activity.getApplicationContext().getSystemService(WifiManager.class).createMulticastLock("swarm-nearby");
        lock.setReferenceCounted(false);
    }

    @Override
    public void turn(boolean on) {
        if (on) lock.acquire();
        else lock.release();
        if (on) activity.runOnUiThread(this::ask);
    }

    /** Once per start of the app, and only on a network where somebody could be near. NearbyNetwork keeps trying meanwhile. */
    private void ask() {
        if (asked || Build.VERSION.SDK_INT < 37 || !isOnSharedNetwork()) return;
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.ACCESS_LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED) return;
        asked = true;
        ActivityCompat.requestPermissions(activity, new String[] { Manifest.permission.ACCESS_LOCAL_NETWORK }, REQUEST);
    }

    private boolean isOnSharedNetwork() {
        ConnectivityManager networks = activity.getSystemService(ConnectivityManager.class);
        for (Network network : networks.getAllNetworks()) {
            NetworkCapabilities can = networks.getNetworkCapabilities(network);
            if (can != null && (can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return true;
        }
        return false;
    }
}
