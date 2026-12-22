package de.zumpelars.lzhost;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Sony cameras on the phone's USB port (host mode), PTP interface class 6. */
final class UsbCameras {

    static final int SONY_VENDOR_ID = 0x054c;
    private static final String PERMISSION = "de.zumpelars.lzhost.USB_PERMISSION";

    interface Opened {
        void ok();

        void failed(Exception e);
    }

    private static final class Link {
        UsbDeviceConnection connection;
        UsbInterface ptp;
        BulkPipe pipe;
    }

    private final Context context;
    private final UsbManager manager;
    private final Map<String, Link> open = new HashMap<>();

    UsbCameras(Context context) {
        this.context = context.getApplicationContext();
        this.manager = (UsbManager) this.context.getSystemService(Context.USB_SERVICE);
    }

    boolean available() {
        return manager != null && context.getPackageManager().hasSystemFeature("android.hardware.usb.host");
    }

    /** Only bodies that offer PTP: in mass storage mode there is nothing to talk to. */
    List<UsbDevice> list() {
        List<UsbDevice> out = new ArrayList<>();
        for (UsbDevice d : manager.getDeviceList().values()) {
            if (d.getVendorId() == SONY_VENDOR_ID && ptp(d) != null) out.add(d);
        }
        return out;
    }

    /** Android hands out the serial number only after the user allowed the device. */
    String serial(UsbDevice d) {
        try {
            String s = manager.hasPermission(d) ? d.getSerialNumber() : null;
            return s == null ? "" : s;
        } catch (SecurityException e) {
            return "";
        }
    }

    private static UsbInterface ptp(UsbDevice d) {
        for (int i = 0; i < d.getInterfaceCount(); i++) {
            if (d.getInterface(i).getInterfaceClass() == UsbConstants.USB_CLASS_STILL_IMAGE) return d.getInterface(i);
        }
        return null;
    }

    /** Asks for the permission when Android has not given it yet, then opens. */
    void open(String id, Opened done) {
        UsbDevice device = manager.getDeviceList().get(id);
        if (device == null) {
            done.failed(new IOException(id + " is no longer connected"));
            return;
        }
        if (manager.hasPermission(device)) {
            claim(id, device, done);
            return;
        }
        // One action per question, so two cameras asked at once do not mix up their answers.
        String action = PERMISSION + "." + device.getDeviceId();
        BroadcastReceiver answer = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                context.unregisterReceiver(this);
                if (manager.hasPermission(device)) claim(id, device, done);
                else done.failed(new IOException("usb-permission-denied"));
            }
        };
        ContextCompat.registerReceiver(context, answer, new IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED);
        // Mutable: the system adds its answer to the intent.
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0;
        Intent intent = new Intent(action).setPackage(context.getPackageName());
        manager.requestPermission(device, PendingIntent.getBroadcast(context, 0, intent, flags));
    }

    private void claim(String id, UsbDevice device, Opened done) {
        try {
            close(id);
            Link link = connect(device);
            synchronized (open) {
                open.put(id, link);
            }
        } catch (IOException | RuntimeException e) {
            done.failed(e);
            return;
        }
        done.ok();
    }

    private Link connect(UsbDevice device) throws IOException {
        UsbInterface ptp = ptp(device);
        UsbEndpoint in = null;
        UsbEndpoint out = null;
        for (int i = 0; ptp != null && i < ptp.getEndpointCount(); i++) {
            UsbEndpoint e = ptp.getEndpoint(i);
            if (e.getType() != UsbConstants.USB_ENDPOINT_XFER_BULK) continue;
            if (e.getDirection() == UsbConstants.USB_DIR_IN) in = e;
            else out = e;
        }
        if (in == null || out == null) throw new IOException("PTP bulk endpoints not found");
        UsbDeviceConnection connection = manager.openDevice(device);
        if (connection == null) throw new IOException("USB device could not be opened");
        if (!connection.claimInterface(ptp, true)) {
            connection.close();
            throw new IOException("USB camera is in use by another app");
        }
        UsbEndpoint epIn = in;
        UsbEndpoint epOut = out;
        Link link = new Link();
        link.connection = connection;
        link.ptp = ptp;
        link.pipe = new BulkPipe(new BulkPipe.Endpoints() {
            @Override
            public int out(byte[] data, int offset, int length, int timeoutMs) {
                return connection.bulkTransfer(epOut, data, offset, length, timeoutMs);
            }

            @Override
            public int in(byte[] data, int length, int timeoutMs) {
                return connection.bulkTransfer(epIn, data, length, timeoutMs);
            }
        });
        return link;
    }

    BulkPipe pipe(String id) throws IOException {
        synchronized (open) {
            Link link = open.get(id);
            if (link == null) throw new IOException(id + " not open");
            return link.pipe;
        }
    }

    void close(String id) {
        Link link;
        synchronized (open) {
            link = open.remove(id);
        }
        if (link == null) return;
        link.connection.releaseInterface(link.ptp);
        link.connection.close();
    }

    void closeAll() {
        List<String> ids;
        synchronized (open) {
            ids = new ArrayList<>(open.keySet());
        }
        for (String id : ids) close(id);
    }
}
