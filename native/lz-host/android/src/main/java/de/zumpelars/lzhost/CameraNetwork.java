package de.zumpelars.lzhost;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import java.io.IOException;
import java.net.InetAddress;
import java.net.Socket;

/**
 * Sockets on the network the camera is in. A camera's own Wi-Fi or a router
 * without internet is not Android's default network: without this the
 * connection would go out over mobile data and never arrive.
 */
final class CameraNetwork implements Tcp.Sockets {

    private final ConnectivityManager manager;

    CameraNetwork(Context context) {
        manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
    }

    @Override
    public Socket create(InetAddress address) throws IOException {
        Network n = reaching(address);
        return n == null ? new Socket() : n.getSocketFactory().createSocket();
    }

    /** The non-mobile network with a route of its own to `address`; null: leave it to Android (e.g. the phone's hotspot). */
    private Network reaching(InetAddress address) {
        if (manager == null) return null;
        for (Network n : manager.getAllNetworks()) {
            NetworkCapabilities caps = manager.getNetworkCapabilities(n);
            LinkProperties link = manager.getLinkProperties(n);
            if (caps == null || link == null || caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) continue;
            for (RouteInfo r : link.getRoutes()) {
                if (!r.isDefaultRoute() && r.matches(address)) return n;
            }
        }
        return null;
    }
}
