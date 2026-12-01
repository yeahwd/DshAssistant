package ai.deepseek.harness.mobile;

import org.json.JSONArray;
import org.json.JSONObject;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.HttpsURLConnection;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.util.UUID;

/** Exercises the Android application's transport against a private TLS worker using an isolated JVM trust store. */
public final class LiveCheck {
    public static void main(String[] args) throws Exception {
        KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
        store.load(null, null);
        try (var stream = Files.newInputStream(Path.of(System.getenv("S33_CA_PEM")))) {
            store.setCertificateEntry("fixture", CertificateFactory.getInstance("X.509").generateCertificate(stream));
        }
        var trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        trust.init(store);
        var ctx = SSLContext.getInstance("TLS");
        ctx.init(null, trust.getTrustManagers(), null);
        HttpsURLConnection.setDefaultSSLSocketFactory(ctx.getSocketFactory());
        var api = new Workplace(System.getenv("S33_ORIGIN"));
        var discarded = new java.util.concurrent.atomic.AtomicReference<String>();
        boolean retained = api.loginForDevice(System.getenv("S33_USER"), System.getenv("S33_KEY"), issued -> {
            discarded.set(issued.optString("token"));
            return false;
        });
        if (retained || discarded.get() == null) throw new AssertionError("Expected an abandoned foreground login");
        try {
            api.session(discarded.get());
            throw new AssertionError("Unretained login left an active session");
        } catch (Workplace.Failure expected) { if (expected.status != 401) throw expected; }
        var account = api.login(System.getenv("S33_USER"), System.getenv("S33_KEY"));
        var token = account.getString("token");
        var task = UUID.randomUUID().toString();
        byte[] bytes = "Android workplace attachment\nCheck the server result\n".getBytes(StandardCharsets.UTF_8);
        String hash = Workplace.digest(bytes);
        String state = "";
        try {
            if (!api.session(token).getString("user").equals(account.getString("user"))) throw new AssertionError("Unexpected account");
            api.submit(token, task, "Android attachment check", "android.txt", bytes);
            api.submit(token, task, "Android attachment check", "android.txt", bytes);
            long until = System.nanoTime() + 60_000_000_000L;
            while (!state.equals("succeeded") && System.nanoTime() < until) {
                Thread.sleep(200);
                JSONArray list = api.history(token);
                int matches = 0;
                for (int i=0; i<list.length(); i++) {
                    var item = list.getJSONObject(i);
                    if (task.equals(item.getString("id"))) { matches++; state = item.getString("state"); }
                }
                if (matches != 1) throw new AssertionError("Task history did not contain one receipt");
            }
            if (!state.equals("succeeded") || !api.result(token, task).trim().endsWith(hash)) throw new AssertionError("Invalid worker result");
        } finally { api.logout(token); }
        try {
            api.result(token, task);
            throw new AssertionError("Logged-out session read a result");
        } catch (Workplace.Failure expected) { if (expected.status != 401) throw expected; }
        String revokeDir = System.getenv("S33_REVOKE_DIR");
        boolean revoked = false;
        if (revokeDir != null && !revokeDir.isEmpty()) {
            String second = api.login(System.getenv("S33_USER"), System.getenv("S33_KEY")).getString("token");
            api.result(second, task);
            Path directory = Path.of(revokeDir);
            Files.createFile(directory.resolve("request"));
            long deadline = System.nanoTime() + 10_000_000_000L;
            while (!Files.exists(directory.resolve("ack")) && System.nanoTime() < deadline) Thread.sleep(30);
            if (!Files.exists(directory.resolve("ack"))) throw new AssertionError("Administrator did not acknowledge revocation");
            try {
                api.result(second, task);
                throw new AssertionError("Revoked session read a result");
            } catch (Workplace.Failure expected) {
                if (expected.status != 401 && expected.status != 403) throw expected;
                revoked = true;
            }
        }
        System.out.println(new JSONObject().put("taskId", task).put("inputSha256", hash).put("adminRevoked", revoked).put("discardedLoginRevoked", true));
    }
}
