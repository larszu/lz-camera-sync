package de.zumpelars.lzhost;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** SSH host key fingerprints in the two forms cameras show, as in electron/ssh-tunnel.cjs. */
final class Fingerprints {

    private static final String B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

    final String sha256;
    final String md5;

    Fingerprints(byte[] key) {
        sha256 = "SHA256:" + base64(digest("SHA-256", key));
        StringBuilder hex = new StringBuilder();
        for (byte b : digest("MD5", key)) {
            if (hex.length() > 0) hex.append(':');
            hex.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        }
        md5 = hex.toString();
    }

    boolean matches(String confirmed) {
        return sha256.equals(confirmed) || md5.equals(confirmed);
    }

    private static byte[] digest(String algorithm, byte[] data) {
        try {
            return MessageDigest.getInstance(algorithm).digest(data);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Without padding. java.util.Base64 needs API 26. */
    private static String base64(byte[] data) {
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < data.length; i += 3) {
            int left = data.length - i;
            int v = (data[i] & 255) << 16 | (left > 1 ? (data[i + 1] & 255) << 8 : 0) | (left > 2 ? data[i + 2] & 255 : 0);
            for (int k = 0; k <= Math.min(left, 3); k++) s.append(B64.charAt((v >> (18 - 6 * k)) & 63));
        }
        return s.toString();
    }
}
