package de.zumpelars.lzhost;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.MulticastSocket;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Finds Sony cameras on the network, same search as electron/discovery.cjs:
 * SSDP for the DigitalImaging service, then dd.xml and DigitalImagingDesc.xml.
 */
final class Discovery {

    static final String SERVICE = "urn:schemas-sony-com:service:DigitalImaging:1";
    private static final String GROUP = "239.255.255.250";
    private static final int GROUP_PORT = 1900;
    private static final int HTTP_TIMEOUT_MS = 3000;
    private static final int HTTP_MAX = 256 * 1024;
    private static final int[] SEND_AT_MS = { 0, 400, 1200 };

    static final class Found {
        String ip;
        String name;
        String model;
        String serial;
        String firmware;
        String mac;
        boolean ssh;
        boolean pairing;
        boolean remote;
    }

    private final Tcp.Sockets sockets;

    Discovery(Tcp.Sockets sockets) {
        this.sockets = sockets;
    }

    /** Searches for `ms` milliseconds on every network interface. */
    List<Found> search(int ms) throws IOException {
        Map<String, String> answers = Collections.synchronizedMap(new TreeMap<>());
        List<Found> found = new ArrayList<>();
        ExecutorService pool = Executors.newCachedThreadPool();
        try {
            List<Future<Void>> searches = new ArrayList<>();
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                for (InetAddress address : addresses(ni)) {
                    searches.add(pool.submit(() -> {
                        ask(ni, address, ms, answers);
                        return null;
                    }));
                }
            }
            // An interface without multicast fails alone; the others go on.
            for (Future<Void> s : searches) result(s);

            List<Future<Found>> details = new ArrayList<>();
            for (Map.Entry<String, String> a : new TreeMap<>(answers).entrySet()) {
                details.add(pool.submit((Callable<Found>) () -> describe(a.getKey(), a.getValue())));
            }
            for (Future<Found> d : details) {
                Found f = result(d);
                if (f != null) found.add(f);
            }
        } finally {
            pool.shutdownNow();
        }
        return found;
    }

    private static <T> T result(Future<T> f) throws IOException {
        try {
            return f.get();
        } catch (java.util.concurrent.ExecutionException e) {
            return null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("search interrupted", e);
        }
    }

    private static List<InetAddress> addresses(NetworkInterface ni) {
        List<InetAddress> out = new ArrayList<>();
        try {
            if (!ni.isUp() || ni.isLoopback()) return out;
        } catch (SocketException e) {
            return out;
        }
        for (InetAddress a : Collections.list(ni.getInetAddresses())) if (a instanceof Inet4Address) out.add(a);
        return out;
    }

    private static void ask(NetworkInterface ni, InetAddress address, int ms, Map<String, String> answers) throws IOException {
        byte[] question = ("M-SEARCH * HTTP/1.1\r\nHOST: " + GROUP + ":" + GROUP_PORT + "\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: " + SERVICE + "\r\n\r\n")
            .getBytes(StandardCharsets.US_ASCII);
        try (MulticastSocket socket = new MulticastSocket(new InetSocketAddress(address, 0))) {
            socket.setNetworkInterface(ni);
            InetAddress group = InetAddress.getByName(GROUP);
            long start = System.nanoTime();
            int sent = 0;
            byte[] buf = new byte[4096];
            for (;;) {
                int elapsed = (int) ((System.nanoTime() - start) / 1_000_000);
                if (elapsed >= ms) return;
                if (sent < SEND_AT_MS.length && elapsed >= SEND_AT_MS[sent]) {
                    socket.send(new DatagramPacket(question, question.length, group, GROUP_PORT));
                    sent++;
                    continue;
                }
                int until = sent < SEND_AT_MS.length ? Math.min(ms, SEND_AT_MS[sent]) : ms;
                socket.setSoTimeout(Math.max(1, until - elapsed));
                DatagramPacket packet = new DatagramPacket(buf, buf.length);
                try {
                    socket.receive(packet);
                } catch (java.net.SocketTimeoutException e) {
                    continue;
                }
                String location = location(new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8));
                if (location != null) answers.put(packet.getAddress().getHostAddress(), location);
            }
        }
    }

    /** The address of dd.xml from an SSDP answer, null when it is not a camera. */
    static String location(String answer) {
        if (!answer.contains("DigitalImaging")) return null;
        Matcher m = Pattern.compile("LOCATION:\\s*(\\S+)", Pattern.CASE_INSENSITIVE).matcher(answer);
        return m.find() ? m.group(1) : null;
    }

    Found describe(String ip, String location) throws IOException {
        URI base = URI.create(location);
        String dd = get(base);
        String desc = get(base.resolve(tag(dd, "SCPDURL", "/DigitalImagingDesc.xml")));
        Found f = new Found();
        f.ip = ip;
        f.name = tag(dd, "friendlyName", "");
        f.model = tag(desc, "X_ModelName", f.name.isEmpty() ? "Sony" : f.name);
        f.serial = tag(desc, "X_SerialVersion", "");
        f.firmware = tag(desc, "X_FirmwareVersion", "");
        f.mac = tag(desc, "X_MacAddress", "");
        f.ssh = tag(desc, "X_SSH_Support", "").equals("Enable");
        f.pairing = tag(desc, "X_PTP_PairingNecessity", "").matches("Necessary|Enable");
        f.remote = !tag(desc, "X_PTP_RemoteControlSupport", "").equals("Disable");
        return f;
    }

    static String tag(String xml, String name, String missing) {
        Matcher m = Pattern.compile("<" + name + ">([^<]*)<").matcher(xml);
        return m.find() && !m.group(1).isEmpty() ? m.group(1) : missing;
    }

    /**
     * A plain HTTP/1.0 GET. The camera only speaks unencrypted HTTP, which
     * Android's own client refuses; allowing it there would allow it for the
     * whole app.
     */
    private String get(URI url) throws IOException {
        if (!"http".equals(url.getScheme()) || url.getHost() == null) throw new IOException("not an http address: " + url);
        int port = url.getPort() < 0 ? 80 : url.getPort();
        String path = url.getRawPath() == null || url.getRawPath().isEmpty() ? "/" : url.getRawPath();
        if (url.getRawQuery() != null) path += "?" + url.getRawQuery();
        try (Socket socket = Tcp.connect(sockets, url.getHost(), port)) {
            socket.setSoTimeout(HTTP_TIMEOUT_MS);
            socket.getOutputStream().write(("GET " + path + " HTTP/1.0\r\nHost: " + url.getHost() + ":" + port + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            InputStream in = socket.getInputStream();
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) >= 0) {
                body.write(buf, 0, n);
                if (body.size() > HTTP_MAX) throw new IOException("answer too long");
            }
            String answer = new String(body.toByteArray(), StandardCharsets.UTF_8);
            int head = answer.indexOf("\r\n\r\n");
            if (head < 0 || !answer.matches("(?s)HTTP/1\\.[01] 200 .*")) throw new IOException("no answer from " + url);
            return answer.substring(head + 4);
        }
    }
}
