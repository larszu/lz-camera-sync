package de.zumpelars.lzhost;

import android.content.Intent;
import android.content.res.Configuration;
import android.hardware.usb.UsbDevice;
import android.net.Uri;
import android.util.Base64;
import android.view.Window;
import androidx.activity.result.ActivityResult;
import androidx.core.view.WindowCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The native half of window.lzHost (electron/ptp-host.d.ts) on Android. Bytes
 * cross the bridge as base64; src/native/host.ts turns them back. All PTP
 * framing stays in src/core.
 */
@CapacitorPlugin(name = "LzHost")
public class LzHostPlugin extends Plugin {

    private interface Job {
        JSObject run() throws Exception;
    }

    /** One open camera: its calls run one after the other, in the order they came in. */
    private static final class Line {
        final ExecutorService queue = Executors.newSingleThreadExecutor();
        final BytePipe pipe;

        Line(BytePipe pipe) {
            this.pipe = pipe;
        }
    }

    private final ExecutorService io = Executors.newCachedThreadPool();
    private final Map<String, Line> lines = new ConcurrentHashMap<>();
    private final AtomicInteger nextLine = new AtomicInteger(1);

    private CameraNetwork network;
    private SshTunnels tunnels;
    private Discovery discovery;
    private UsbCameras usb;
    private LoginStore logins;
    private TextReader reader;

    @Override
    public void load() {
        network = new CameraNetwork(getContext());
        tunnels = new SshTunnels(network);
        discovery = new Discovery(network);
        usb = new UsbCameras(getContext());
        logins = new LoginStore(getContext());
        reader = new TextReader();
        readableStatusBar(getContext().getResources().getConfiguration());
    }

    /** Dark clock and battery on the light page, light ones on the dark page. The page follows the system the same way. */
    private void readableStatusBar(Configuration c) {
        boolean night = (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        Window window = getActivity().getWindow();
        getActivity().runOnUiThread(() -> WindowCompat.getInsetsController(window, window.getDecorView()).setAppearanceLightStatusBars(!night));
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration c) {
        readableStatusBar(c);
    }

    @Override
    protected void handleOnDestroy() {
        for (String id : lines.keySet()) closeLine(id);
        usb.closeAll();
        reader.close();
        io.shutdown();
    }

    private void run(ExecutorService on, PluginCall call, Job job) {
        try {
            on.execute(() -> {
                try {
                    JSObject result = job.run();
                    if (result == null) call.resolve();
                    else call.resolve(result);
                } catch (Exception e) {
                    fail(call, e);
                }
            });
        } catch (RejectedExecutionException e) {
            call.reject("connection closed");
        }
    }

    private static void fail(PluginCall call, Exception e) {
        call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
    }

    private static byte[] bytes(PluginCall call) {
        return Base64.decode(call.getString("data", ""), Base64.NO_WRAP);
    }

    private static JSObject data(byte[] bytes) {
        return new JSObject().put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
    }

    // ── USB ──────────────────────────────────────────────────────────────

    @PluginMethod
    public void usbList(PluginCall call) {
        run(io, call, () -> {
            JSArray devices = new JSArray();
            if (usb.available()) {
                for (UsbDevice d : usb.list()) {
                    String model = d.getProductName();
                    devices.put(
                        new JSObject()
                            .put("id", d.getDeviceName())
                            .put("model", model == null || model.isEmpty() ? "Sony camera" : model)
                            .put("serial", usb.serial(d))
                            .put("productId", d.getProductId())
                    );
                }
            }
            JSObject out = new JSObject().put("devices", devices);
            if (!usb.available()) out.put("reason", "usb-host-missing");
            return out;
        });
    }

    @PluginMethod
    public void usbOpen(PluginCall call) {
        String id = call.getString("id", "");
        usb.open(
            id,
            new UsbCameras.Opened() {
                @Override
                public void ok() {
                    call.resolve();
                }

                @Override
                public void failed(Exception e) {
                    fail(call, e);
                }
            }
        );
    }

    // src/core sends the next USB call only after the one before answered, so
    // cameras may work side by side here without mixing up their own order.

    @PluginMethod
    public void usbWrite(PluginCall call) {
        run(io, call, () -> {
            usb.pipe(call.getString("id", "")).write(bytes(call));
            return null;
        });
    }

    @PluginMethod
    public void usbRead(PluginCall call) {
        run(io, call, () -> data(usb.pipe(call.getString("id", "")).read()));
    }

    @PluginMethod
    public void usbClose(PluginCall call) {
        run(io, call, () -> {
            usb.close(call.getString("id", ""));
            return null;
        });
    }

    // ── TCP (PTP/IP) ─────────────────────────────────────────────────────

    @PluginMethod
    public void tcpOpen(PluginCall call) {
        run(io, call, () -> {
            String host = call.getString("host", "");
            int port = call.getInt("port", 0);
            JSObject ssh = call.getObject("ssh");
            BytePipe pipe;
            if (ssh == null) {
                Socket socket = Tcp.connect(network, host, port);
                pipe = new BytePipe(socket.getInputStream(), socket.getOutputStream(), socket);
            } else {
                pipe = tunnels.open(
                    host,
                    ssh.getInteger("port", SshTunnels.SSH_PORT),
                    ssh.getString("user", ""),
                    ssh.getString("password", ""),
                    ssh.getString("fingerprint", ""),
                    port
                );
            }
            String id = "tcp" + nextLine.getAndIncrement();
            lines.put(id, new Line(pipe));
            return new JSObject().put("id", id);
        });
    }

    private Line line(PluginCall call) {
        String id = call.getString("id", "");
        Line line = lines.get(id);
        if (line == null) call.reject(id + " not open");
        return line;
    }

    @PluginMethod
    public void tcpWrite(PluginCall call) {
        Line line = line(call);
        if (line == null) return;
        run(line.queue, call, () -> {
            line.pipe.write(bytes(call));
            return null;
        });
    }

    @PluginMethod
    public void tcpRead(PluginCall call) {
        Line line = line(call);
        if (line == null) return;
        line.pipe.read(
            new BytePipe.Reader() {
                @Override
                public void data(byte[] bytes) {
                    call.resolve(LzHostPlugin.data(bytes));
                }

                @Override
                public void failed(IOException error) {
                    fail(call, error);
                }
            }
        );
    }

    @PluginMethod
    public void tcpClose(PluginCall call) {
        run(io, call, () -> {
            closeLine(call.getString("id", ""));
            return null;
        });
    }

    private void closeLine(String id) {
        Line line = lines.remove(id);
        if (line == null) return;
        line.queue.shutdown();
        line.pipe.close();
    }

    // ── Search and stored logins ─────────────────────────────────────────

    @PluginMethod
    public void discover(PluginCall call) {
        run(io, call, () -> {
            JSArray cameras = new JSArray();
            for (Discovery.Found f : discovery.search(2500)) {
                cameras.put(
                    new JSObject()
                        .put("ip", f.ip)
                        .put("name", f.name)
                        .put("model", f.model)
                        .put("serial", f.serial)
                        .put("firmware", f.firmware)
                        .put("mac", f.mac)
                        .put("ssh", f.ssh)
                        .put("pairing", f.pairing)
                        .put("remote", f.remote)
                );
            }
            return new JSObject().put("cameras", cameras);
        });
    }

    @PluginMethod
    public void loginGet(PluginCall call) {
        run(io, call, () -> {
            String login = logins.get(call.getString("key", ""));
            return login == null ? new JSObject() : new JSObject().put("login", new JSObject(login));
        });
    }

    @PluginMethod
    public void loginSet(PluginCall call) {
        run(io, call, () -> {
            JSObject login = new JSObject().put("user", call.getString("user", "")).put("password", call.getString("password", ""));
            logins.set(call.getString("key", ""), login.toString());
            return null;
        });
    }

    @PluginMethod
    public void loginRemove(PluginCall call) {
        run(io, call, () -> {
            logins.remove(call.getString("key", ""));
            return null;
        });
    }

    // ── Text in a picture (timecode on a camera's display) ───────────────

    @PluginMethod
    public void readText(PluginCall call) {
        run(io, call, () -> {
            JSArray lines = new JSArray();
            for (String line : reader.lines(Base64.decode(call.getString("image", ""), Base64.NO_WRAP))) lines.put(line);
            return new JSObject().put("lines", lines);
        });
    }

    // ── Files ────────────────────────────────────────────────────────────

    /** The web view cannot download; Android's own dialog asks where the file goes. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json")
            .putExtra(Intent.EXTRA_TITLE, call.getString("name", "lz-camera-sync.json"));
        startActivityForResult(call, intent, "fileChosen");
    }

    @ActivityCallback
    private void fileChosen(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri target = result.getData() == null ? null : result.getData().getData();
        run(io, call, () -> {
            if (target != null) {
                try (OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
                    if (out == null) throw new IOException("file could not be written");
                    out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
                }
            }
            return new JSObject().put("saved", target != null);
        });
    }
}
