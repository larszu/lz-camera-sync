package de.zumpelars.lzhost;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.Arrays;

/**
 * One open byte stream, read the way electron/main.cjs does it: a thread takes
 * in everything that arrives, so the camera's event channel never fills up
 * while nobody asks for it; {@link #read} hands out the next piece or waits.
 */
final class BytePipe implements Closeable {

    interface Reader {
        void data(byte[] bytes);

        void failed(IOException error);
    }

    private static final int CHUNK = 64 * 1024;

    private final InputStream in;
    private final OutputStream out;
    private final Closeable owner;
    private final ArrayDeque<byte[]> chunks = new ArrayDeque<>();
    private final ArrayDeque<Reader> waiting = new ArrayDeque<>();
    private IOException error;
    private boolean closed;

    /** @param owner closed together with the pipe, exactly once (socket, SSH channel) */
    BytePipe(InputStream in, OutputStream out, Closeable owner) {
        this.in = in;
        this.out = out;
        this.owner = owner;
        Thread t = new Thread(this::pump, "lz-pipe");
        t.setDaemon(true);
        t.start();
    }

    private void pump() {
        byte[] buf = new byte[CHUNK];
        try {
            int n;
            while ((n = in.read(buf)) >= 0) {
                if (n > 0) deliver(Arrays.copyOf(buf, n));
            }
            end(new IOException("connection closed"));
        } catch (IOException e) {
            end(new IOException("connection closed: " + e.getMessage(), e));
        }
    }

    private void deliver(byte[] bytes) {
        Reader r;
        synchronized (this) {
            r = waiting.poll();
            if (r == null) {
                chunks.add(bytes);
                return;
            }
        }
        r.data(bytes);
    }

    private void end(IOException e) {
        Reader[] open;
        boolean first;
        synchronized (this) {
            if (error == null) error = e;
            open = waiting.toArray(new Reader[0]);
            waiting.clear();
            first = !closed;
            closed = true;
        }
        for (Reader r : open) r.failed(e);
        if (first) {
            try {
                owner.close();
            } catch (IOException ignored) {
                // already gone
            }
        }
    }

    /** Answers with what is there, otherwise with the next piece that arrives. */
    void read(Reader r) {
        byte[] next;
        IOException failed;
        synchronized (this) {
            next = chunks.poll();
            failed = error;
            if (next == null && failed == null) {
                waiting.add(r);
                return;
            }
        }
        if (next != null) r.data(next);
        else r.failed(failed);
    }

    void write(byte[] bytes) throws IOException {
        synchronized (this) {
            if (error != null) throw error;
        }
        synchronized (out) {
            out.write(bytes);
            out.flush();
        }
    }

    @Override
    public void close() {
        end(new IOException("connection closed"));
    }
}
