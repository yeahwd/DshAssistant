package ai.deepseek.harness.mobile;

import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONObject;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Only session credentials are retained. The account key used to sign in never enters storage. */
final class Vault {
    private static final String ALIAS = "workplace.session.aes.v1";
    private final Context app;
    final SharedPreferences prefs;

    Vault(Context context) {
        app = context.getApplicationContext();
        prefs = app.getSharedPreferences("workplace", Context.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (keys.containsAlias(ALIAS)) return (SecretKey) keys.getKey(ALIAS, null);
        if (!create) throw new IOException("Session key unavailable");
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }

    JSONObject read() throws Exception {
        String encrypted = prefs.getString("session", null);
        if (encrypted == null) return null;
        JSONObject box = new JSONObject(encrypted);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Base64.decode(box.getString("iv"), Base64.NO_WRAP)));
        return new JSONObject(new String(cipher.doFinal(Base64.decode(box.getString("data"), Base64.NO_WRAP)), StandardCharsets.UTF_8));
    }

    void save(JSONObject session) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] data = cipher.doFinal(session.toString().getBytes(StandardCharsets.UTF_8));
        JSONObject box = new JSONObject().put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .put("data", Base64.encodeToString(data, Base64.NO_WRAP));
        write(prefs.edit().putString("session", box.toString()));
    }

    static void write(SharedPreferences.Editor edit) throws IOException {
        if (!edit.commit()) throw new IOException("Session storage unavailable");
    }

    void forget() throws Exception {
        // Clearing the keystore key also invalidates the ciphertext if deleting preferences fails.
        try {
            KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
            keys.load(null);
            if (keys.containsAlias(ALIAS)) keys.deleteEntry(ALIAS);
        } finally {
            try { write(prefs.edit().clear()); }
            finally {
                app.getSystemService(NotificationManager.class).cancelAll();
                File[] exports = new File(app.getCacheDir(), "results").listFiles();
                if (exports != null) for (File file : exports) {
                    var uri = androidx.core.content.FileProvider.getUriForFile(app, app.getPackageName() + ".files", file);
                    app.revokeUriPermission(uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    java.nio.file.Files.deleteIfExists(file.toPath());
                }
            }
        }
    }
}
