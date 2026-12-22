package de.zumpelars.lzhost;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.NoRouteToHostException;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import org.junit.Test;

/** The words src/ui/actions.ts looks for, and the fingerprint forms. */
public class TcpTest {

    private static String named(IOException e) {
        return Tcp.named(e, "192.0.2.7", 15740).getMessage();
    }

    @Test
    public void errorsAreNamedLikeOnTheDesktop() {
        assertEquals("192.0.2.7:15740 timed out", named(new SocketTimeoutException("failed to connect after 5000ms")));
        assertEquals("ECONNREFUSED 192.0.2.7:15740", named(new ConnectException("isConnected failed: ECONNREFUSED (Connection refused)")));
        assertEquals("EHOSTUNREACH 192.0.2.7:15740", named(new ConnectException("isConnected failed: EHOSTUNREACH (No route to host)")));
        assertEquals("EHOSTUNREACH 192.0.2.7:15740", named(new NoRouteToHostException()));
        assertEquals("ENETUNREACH 192.0.2.7:15740", named(new ConnectException("connect failed: ENETUNREACH (Network is unreachable)")));
    }

    @Test
    public void aClosedPortIsRefusedAndTheSocketGivenBack() throws Exception {
        int port;
        try (ServerSocket s = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            port = s.getLocalPort();
        }
        Socket socket = new Socket();
        IOException e = assertThrows(IOException.class, () -> Tcp.connect(a -> socket, "127.0.0.1", port));
        assertEquals("ECONNREFUSED 127.0.0.1:" + port, e.getMessage());
        assertTrue(socket.isClosed());
    }

    @Test
    public void fingerprintsLookLikeInTheCameraMenu() {
        byte[] key = { 0, 0, 0, 11, 115, 115, 104, 45, 101, 100, 50, 53, 53, 49, 57, 1, 2, 3, (byte) 250 };
        Fingerprints fp = new Fingerprints(key);
        assertEquals("SHA256:EN9itw1fGstc0WeREJ5dq7C9LJYlKyAQ4ZaUM7EWb+w", fp.sha256);
        assertEquals("52:fc:90:b6:4e:57:48:e5:a2:33:c8:a0:a9:5d:17:be", fp.md5);
        assertTrue(fp.matches(fp.md5));
        assertFalse(fp.matches("SHA256:other"));
        assertFalse(fp.matches(null));
    }
}
