package de.zumpelars.lzhost;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.junit.After;
import org.junit.Test;

/** The two XML files come from a local HTTP server; tag names as in electron/discovery.cjs. */
public class DiscoveryTest {

    private ServerSocket server;
    private final Discovery discovery = new Discovery(a -> new Socket());

    private String serve(Map<String, String> files) throws IOException {
        server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
        Thread t = new Thread(() -> {
            while (!server.isClosed()) {
                try (Socket s = server.accept()) {
                    StringBuilder head = new StringBuilder();
                    while (head.indexOf("\r\n\r\n") < 0) head.append((char) s.getInputStream().read());
                    String body = files.get(head.toString().split(" ")[1]);
                    String answer = body == null ? "HTTP/1.0 404 Not Found\r\n\r\n" : "HTTP/1.0 200 OK\r\nContent-Type: text/xml\r\n\r\n" + body;
                    s.getOutputStream().write(answer.getBytes(StandardCharsets.UTF_8));
                } catch (IOException e) {
                    return;
                }
            }
        });
        t.setDaemon(true);
        t.start();
        return "http://127.0.0.1:" + server.getLocalPort() + "/dd.xml";
    }

    @After
    public void stop() throws IOException {
        if (server != null) server.close();
    }

    @Test
    public void onlyADigitalImagingAnswerIsACamera() {
        String answer = "HTTP/1.1 200 OK\r\nST: " + Discovery.SERVICE + "\r\nLocation: http://192.0.2.7:64321/dd.xml\r\n\r\n";
        assertEquals("http://192.0.2.7:64321/dd.xml", Discovery.location(answer));
        assertNull(Discovery.location("HTTP/1.1 200 OK\r\nST: upnp:rootdevice\r\nLOCATION: http://192.0.2.1/\r\n\r\n"));
    }

    @Test
    public void readsModelSerialAndWhetherItWantsSsh() throws Exception {
        String url = serve(
            Map.of(
                "/dd.xml",
                "<root><friendlyName>A-Kamera</friendlyName><SCPDURL>/di/Desc.xml</SCPDURL></root>",
                "/di/Desc.xml",
                "<X><X_ModelName>ILME-FX3</X_ModelName><X_SerialVersion>0042</X_SerialVersion><X_FirmwareVersion>7.00</X_FirmwareVersion>" +
                "<X_SSH_Support>Enable</X_SSH_Support><X_PTP_PairingNecessity>Unnecessary</X_PTP_PairingNecessity></X>"
            )
        );
        Discovery.Found f = discovery.describe("127.0.0.1", url);
        assertEquals("A-Kamera", f.name);
        assertEquals("ILME-FX3", f.model);
        assertEquals("0042", f.serial);
        assertEquals("7.00", f.firmware);
        assertTrue(f.ssh);
        assertFalse(f.pairing);
        assertTrue(f.remote);
    }

    @Test
    public void aCameraWithoutSshAsksToPair() throws Exception {
        String url = serve(
            Map.of(
                "/dd.xml",
                "<root><friendlyName>B</friendlyName></root>",
                "/DigitalImagingDesc.xml",
                "<X><X_SSH_Support>Disable</X_SSH_Support><X_PTP_PairingNecessity>Necessary</X_PTP_PairingNecessity><X_PTP_RemoteControlSupport>Disable</X_PTP_RemoteControlSupport></X>"
            )
        );
        Discovery.Found f = discovery.describe("127.0.0.1", url);
        assertEquals("B", f.model);
        assertFalse(f.ssh);
        assertTrue(f.pairing);
        assertFalse(f.remote);
    }

    @Test
    public void aMissingDescriptionIsAnError() throws Exception {
        String url = serve(Map.of());
        assertThrows(IOException.class, () -> discovery.describe("127.0.0.1", url));
        assertThrows(IOException.class, () -> discovery.describe("127.0.0.1", "ftp://127.0.0.1/dd.xml"));
    }
}
