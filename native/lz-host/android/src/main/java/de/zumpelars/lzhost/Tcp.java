package de.zumpelars.lzhost;

import java.io.IOException;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NoRouteToHostException;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;

/** Plain TCP, with the error names the shared UI already knows from Node. */
final class Tcp {

    static final int TIMEOUT_MS = 5000;

    /** Gives an unconnected socket on the network that reaches `address`. */
    interface Sockets {
        Socket create(InetAddress address) throws IOException;
    }

    private Tcp() {}

    static Socket connect(Sockets sockets, String host, int port) throws IOException {
        Socket socket = null;
        try {
            InetAddress address = InetAddress.getByName(host);
            socket = sockets.create(address);
            socket.setTcpNoDelay(true);
            socket.connect(new InetSocketAddress(address, port), TIMEOUT_MS);
            return socket;
        } catch (IOException e) {
            if (socket != null) socket.close();
            throw named(e, host, port);
        }
    }

    /** src/ui/actions.ts recognises an unreachable camera by these words. */
    static IOException named(IOException e, String host, int port) {
        String at = host + ":" + port;
        String msg = String.valueOf(e.getMessage());
        if (e instanceof SocketTimeoutException) return new IOException(at + " timed out", e);
        if (e instanceof UnknownHostException || e instanceof NoRouteToHostException || msg.contains("EHOSTUNREACH")) {
            return new IOException("EHOSTUNREACH " + at, e);
        }
        if (msg.contains("ENETUNREACH")) return new IOException("ENETUNREACH " + at, e);
        if (e instanceof ConnectException) return new IOException("ECONNREFUSED " + at, e);
        return e;
    }
}
