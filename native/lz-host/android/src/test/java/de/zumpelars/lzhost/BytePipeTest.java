package de.zumpelars.lzhost;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Against a real local socket. */
public class BytePipeTest {

    private ServerSocket server;
    private Socket camera;
    private Socket phone;
    private BytePipe pipe;

    @Before
    public void connect() throws Exception {
        server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
        phone = Tcp.connect(a -> new Socket(), "127.0.0.1", server.getLocalPort());
        camera = server.accept();
        pipe = new BytePipe(phone.getInputStream(), phone.getOutputStream(), phone);
    }

    @After
    public void close() throws Exception {
        pipe.close();
        camera.close();
        server.close();
    }

    private static CompletableFuture<byte[]> read(BytePipe pipe) {
        CompletableFuture<byte[]> f = new CompletableFuture<>();
        pipe.read(
            new BytePipe.Reader() {
                @Override
                public void data(byte[] bytes) {
                    f.complete(bytes);
                }

                @Override
                public void failed(IOException error) {
                    f.completeExceptionally(error);
                }
            }
        );
        return f;
    }

    private static byte[] get(CompletableFuture<byte[]> f) throws Exception {
        return f.get(5, TimeUnit.SECONDS);
    }

    @Test
    public void aWaitingReadGetsWhatArrivesLater() throws Exception {
        CompletableFuture<byte[]> first = read(pipe);
        camera.getOutputStream().write(new byte[] { 1, 2, (byte) 200 });
        assertArrayEquals(new byte[] { 1, 2, (byte) 200 }, get(first));
    }

    @Test
    public void nothingIsLostWhenNobodyReads() throws Exception {
        byte[] sent = new byte[300_000];
        for (int i = 0; i < sent.length; i++) sent[i] = (byte) (i * 7);
        // Blocks forever unless the pipe takes everything in by itself.
        CompletableFuture.runAsync(() -> {
            try {
                camera.getOutputStream().write(sent);
            } catch (IOException e) {
                throw new RuntimeException(e);
            }
        }).get(5, TimeUnit.SECONDS);
        byte[] got = new byte[sent.length];
        for (int n = 0; n < got.length;) {
            byte[] part = get(read(pipe));
            System.arraycopy(part, 0, got, n, part.length);
            n += part.length;
        }
        assertArrayEquals(sent, got);
    }

    @Test
    public void writesReachTheCamera() throws Exception {
        pipe.write(new byte[] { 9, 8, 7 });
        byte[] got = new byte[3];
        assertEquals(3, camera.getInputStream().readNBytes(got, 0, 3));
        assertArrayEquals(new byte[] { 9, 8, 7 }, got);
    }

    @Test
    public void whatArrivedBeforeTheCameraLeftIsStillRead() throws Exception {
        camera.getOutputStream().write(5);
        camera.close();
        assertArrayEquals(new byte[] { 5 }, get(read(pipe)));
        ExecutionException e = assertThrows(ExecutionException.class, () -> get(read(pipe)));
        assertTrue(e.getCause().getMessage().contains("closed"));
        assertThrows(IOException.class, () -> pipe.write(new byte[] { 1 }));
        assertTrue(phone.isClosed());
    }

    @Test
    public void closingEndsAWaitingRead() {
        CompletableFuture<byte[]> open = read(pipe);
        pipe.close();
        ExecutionException e = assertThrows(ExecutionException.class, () -> get(open));
        assertTrue(e.getCause().getMessage().contains("closed"));
    }
}
