package de.zumpelars.lzhost;

import com.jcraft.jsch.ChannelDirectTCPIP;
import com.jcraft.jsch.HostKey;
import com.jcraft.jsch.HostKeyRepository;
import com.jcraft.jsch.JSch;
import com.jcraft.jsch.JSchException;
import com.jcraft.jsch.Session;
import com.jcraft.jsch.SocketFactory;
import com.jcraft.jsch.UIKeyboardInteractive;
import com.jcraft.jsch.UserInfo;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

/**
 * SSH tunnel to a Sony camera with Access Authentication on: port 22,
 * aes128-ctr, keyboard-interactive login, forwarding to the camera's
 * localhost:15740 (Sony Camera Control PTP 3 Reference, "Connection by SSH").
 * Same behaviour and error texts as electron/ssh-tunnel.cjs.
 */
final class SshTunnels {

    static final int SSH_PORT = 22;
    private static final int TIMEOUT_MS = 10000;

    /** One login, shared by the command and the event channel; ends with its last channel. */
    private static final class Tunnel {
        Session session;
        int channels;
    }

    private final Tcp.Sockets sockets;
    private final Map<String, Tunnel> tunnels = new HashMap<>();

    SshTunnels(Tcp.Sockets sockets) {
        this.sockets = sockets;
    }

    BytePipe open(String host, int sshPort, String user, String password, String fingerprint, int targetPort) throws IOException {
        Tunnel tunnel;
        String key = user + "@" + host + ":" + sshPort;
        synchronized (tunnels) {
            tunnel = tunnels.get(key);
            if (tunnel == null) tunnels.put(key, tunnel = new Tunnel());
        }
        synchronized (tunnel) {
            boolean fresh = tunnel.session == null || !tunnel.session.isConnected();
            if (fresh) {
                tunnel.channels = 0;
                tunnel.session = connect(host, sshPort, user, password, fingerprint);
            }
            try {
                ChannelDirectTCPIP channel = (ChannelDirectTCPIP) tunnel.session.openChannel("direct-tcpip");
                channel.setOrgIPAddress("127.0.0.1");
                channel.setOrgPort(0);
                channel.setHost("localhost");
                channel.setPort(targetPort);
                InputStream in = channel.getInputStream();
                OutputStream out = channel.getOutputStream();
                channel.connect(TIMEOUT_MS);
                tunnel.channels++;
                Tunnel t = tunnel;
                Session session = tunnel.session;
                return new BytePipe(in, out, () -> release(t, session, channel));
            } catch (JSchException e) {
                if (tunnel.channels == 0) tunnel.session.disconnect();
                throw new IOException("ssh channel refused: " + e.getMessage(), e);
            }
        }
    }

    private static void release(Tunnel tunnel, Session session, ChannelDirectTCPIP channel) {
        channel.disconnect();
        synchronized (tunnel) {
            // A session that broke off may already have been replaced.
            if (tunnel.session != session) return;
            if (--tunnel.channels <= 0) session.disconnect();
        }
    }

    private Session connect(String host, int port, String user, String password, String fingerprint) throws IOException {
        KnownKey known = new KnownKey(fingerprint);
        CameraSockets factory = new CameraSockets(sockets);
        Session session;
        try {
            session = new JSch().getSession(user, host, port);
            session.setSocketFactory(factory);
            session.setHostKeyRepository(known);
            session.setUserInfo(new Login(password));
            session.setPassword(password);
            session.setConfig("StrictHostKeyChecking", "yes");
            session.setConfig("cipher.s2c", "aes128-ctr");
            session.setConfig("cipher.c2s", "aes128-ctr");
            session.setConfig("PreferredAuthentications", "keyboard-interactive");
            // One attempt: a camera may lock out after repeated wrong passwords.
            session.setConfig("MaxAuthTries", "1");
            session.setDaemonThread(true);
        } catch (JSchException e) {
            throw new IOException(e.getMessage(), e);
        }
        try {
            session.connect(TIMEOUT_MS);
            return session;
        } catch (JSchException e) {
            session.disconnect();
            if (known.refused != null) throw new IOException(known.refused, e);
            if (factory.failed != null) throw factory.failed;
            // The key was accepted, so what is left is the login itself.
            if (known.accepted && isAuth(e)) throw new IOException("All configured authentication methods failed", e);
            throw new IOException("ssh: " + e.getMessage(), e);
        }
    }

    private static boolean isAuth(JSchException e) {
        String msg = String.valueOf(e.getMessage()).toLowerCase(java.util.Locale.ROOT);
        return msg.contains("auth") || msg.contains("login trials");
    }

    /** Knows exactly one key: the one confirmed for this camera. */
    private static final class KnownKey implements HostKeyRepository {

        private final String confirmed;
        volatile String refused;
        volatile boolean accepted;

        KnownKey(String confirmed) {
            this.confirmed = confirmed;
        }

        @Override
        public int check(String host, byte[] key) {
            Fingerprints seen = new Fingerprints(key);
            if (confirmed != null && !confirmed.isEmpty() && seen.matches(confirmed)) {
                accepted = true;
                return OK;
            }
            boolean unknown = confirmed == null || confirmed.isEmpty();
            refused = "ssh-fingerprint-" + (unknown ? "unknown " : "mismatch ") + seen.sha256 + " " + seen.md5;
            return unknown ? NOT_INCLUDED : CHANGED;
        }

        @Override
        public void add(HostKey hostkey, UserInfo ui) {}

        @Override
        public void remove(String host, String type) {}

        @Override
        public void remove(String host, String type, byte[] key) {}

        @Override
        public String getKnownHostsRepositoryID() {
            return "lz-camera-sync";
        }

        @Override
        public HostKey[] getHostKey() {
            return new HostKey[0];
        }

        @Override
        public HostKey[] getHostKey(String host, String type) {
            return new HostKey[0];
        }
    }

    /** Answers every prompt of the keyboard-interactive login with the password. */
    private static final class Login implements UserInfo, UIKeyboardInteractive {

        private final String password;

        Login(String password) {
            this.password = password;
        }

        @Override
        public String[] promptKeyboardInteractive(String destination, String name, String instruction, String[] prompt, boolean[] echo) {
            String[] answers = new String[prompt.length];
            Arrays.fill(answers, password);
            return answers;
        }

        @Override
        public String getPassphrase() {
            return null;
        }

        @Override
        public String getPassword() {
            return password;
        }

        @Override
        public boolean promptPassword(String message) {
            return true;
        }

        @Override
        public boolean promptPassphrase(String message) {
            return false;
        }

        @Override
        public boolean promptYesNo(String message) {
            return false;
        }

        @Override
        public void showMessage(String message) {}
    }

    /** Remembers why the connection failed; jsch only keeps the text. */
    private static final class CameraSockets implements SocketFactory {

        private final Tcp.Sockets sockets;
        volatile IOException failed;

        CameraSockets(Tcp.Sockets sockets) {
            this.sockets = sockets;
        }

        @Override
        public Socket createSocket(String host, int port) throws IOException {
            try {
                return Tcp.connect(sockets, host, port);
            } catch (IOException e) {
                failed = e;
                throw e;
            }
        }

        @Override
        public InputStream getInputStream(Socket socket) throws IOException {
            return socket.getInputStream();
        }

        @Override
        public OutputStream getOutputStream(Socket socket) throws IOException {
            return socket.getOutputStream();
        }
    }
}
