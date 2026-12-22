package de.zumpelars.lzhost;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class BulkPipeTest {

    private static final class Fake implements BulkPipe.Endpoints {

        final ByteArrayOutputStream got = new ByteArrayOutputStream();
        final List<Integer> pieces = new ArrayList<>();
        byte[] answer = {};
        boolean unplugged;
        int accepts = Integer.MAX_VALUE;

        @Override
        public int out(byte[] data, int offset, int length, int timeoutMs) {
            if (unplugged) return -1;
            int n = Math.min(length, accepts);
            got.write(data, offset, n);
            pieces.add(n);
            return n;
        }

        @Override
        public int in(byte[] data, int length, int timeoutMs) {
            if (unplugged) return -1;
            System.arraycopy(answer, 0, data, 0, answer.length);
            return answer.length;
        }
    }

    private static byte[] ramp(int n) {
        byte[] b = new byte[n];
        for (int i = 0; i < n; i++) b[i] = (byte) (i * 31);
        return b;
    }

    @Test
    public void longDataGoesOutInPiecesAndComplete() throws Exception {
        Fake usb = new Fake();
        new BulkPipe(usb).write(ramp(40_000));
        assertArrayEquals(ramp(40_000), usb.got.toByteArray());
        assertEquals(List.of(16384, 16384, 7232), usb.pieces);
    }

    @Test
    public void aShortTransferIsContinued() throws Exception {
        Fake usb = new Fake();
        usb.accepts = 512;
        new BulkPipe(usb).write(ramp(1200));
        assertArrayEquals(ramp(1200), usb.got.toByteArray());
    }

    @Test
    public void aReadIsAsLongAsWhatArrived() throws Exception {
        Fake usb = new Fake();
        usb.answer = ramp(12);
        assertArrayEquals(ramp(12), new BulkPipe(usb).read());
    }

    @Test
    public void anUnpluggedCameraIsAnError() {
        Fake usb = new Fake();
        usb.unplugged = true;
        assertThrows(IOException.class, () -> new BulkPipe(usb).write(ramp(1)));
        assertThrows(IOException.class, () -> new BulkPipe(usb).read());
    }
}
