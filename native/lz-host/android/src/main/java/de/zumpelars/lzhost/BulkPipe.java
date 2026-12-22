package de.zumpelars.lzhost;

import java.io.IOException;
import java.util.Arrays;

/** The bulk endpoints of one camera, cut into pieces Android accepts. */
final class BulkPipe {

    /** UsbDeviceConnection.bulkTransfer; negative on failure. Both directions start at `offset`. */
    interface Endpoints {
        int out(byte[] data, int offset, int length, int timeoutMs);

        int in(byte[] data, int length, int timeoutMs);
    }

    /** Before Android 9 bulkTransfer cuts anything longer off. A multiple of every USB packet size. */
    static final int MAX = 16 * 1024;
    static final int TIMEOUT_MS = 5000;

    private final Endpoints usb;

    BulkPipe(Endpoints usb) {
        this.usb = usb;
    }

    void write(byte[] data) throws IOException {
        int done = 0;
        do {
            int n = usb.out(data, done, Math.min(MAX, data.length - done), TIMEOUT_MS);
            if (n < 0 || (n == 0 && data.length > 0)) throw new IOException("USB write failed");
            done += n;
        } while (done < data.length);
    }

    byte[] read() throws IOException {
        byte[] buf = new byte[MAX];
        int n = usb.in(buf, MAX, TIMEOUT_MS);
        if (n < 0) throw new IOException("USB read failed or timed out");
        return Arrays.copyOf(buf, n);
    }
}
