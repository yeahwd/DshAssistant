package ai.deepseek.harness.mobile;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** Calls the configured workplace origin. External links supply only a task ID. */
final class Workplace {
    static final int MAX_FILE_BYTES = 65536; // Upper bound of the worker configuration.
    private static final Pattern TASK = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
    private final URI origin;

    Workplace(String address) {
        URI url = URI.create(address.trim());
        if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null || url.getRawUserInfo() != null
                || url.getRawQuery() != null || url.getRawFragment() != null
                || !(url.getRawPath().isEmpty() || "/".equals(url.getRawPath()))
                || url.getPort() == 0 || url.getPort() > 65535) throw new IllegalArgumentException("Invalid HTTPS origin");
        origin = URI.create("https://" + url.getRawAuthority());
    }

    String origin() { return origin.toString(); }

    static String taskId(String id) {
        if (id == null || !TASK.matcher(id).matches()) throw new IllegalArgumentException("Invalid task ID");
        return id;
    }

    static String taskLink(String link) {
        try {
            URI uri = URI.create(link);
            if (!"dsh-workplace".equals(uri.getScheme()) || !"task".equals(uri.getRawAuthority())
                    || uri.getRawQuery() != null || uri.getRawFragment() != null || !uri.getRawPath().startsWith("/")) return null;
            return taskId(uri.getRawPath().substring(1));
        } catch (IllegalArgumentException | NullPointerException invalid) { return null; }
    }

    static JSONObject validateLogin(JSONObject response) throws JSONException, IOException {
        if (!response.getString("token").matches("[0-9a-f]{64}") || response.getString("user").isEmpty()
                || response.getString("org").isEmpty()) throw new IOException("Invalid session response");
        return response;
    }

    JSONObject login(String name, String key) throws Exception {
        return validateLogin(new JSONObject(call("POST", "/mobile/login", null, "application/json",
                json(new JSONObject().put("user", name).put("key", key)))));
    }

    /** The request thread revokes newly issued credentials when the signed-in screen can no longer retain them. */
    boolean loginForDevice(String name, String key, java.util.function.Predicate<JSONObject> retain) throws Exception {
        JSONObject session = login(name, key).put("origin", origin());
        boolean retained = false;
        try {
            retained = retain.test(session);
            return retained;
        } finally {
            if (!retained) logout(session.getString("token"));
        }
    }

    JSONObject session(String token) throws Exception { return new JSONObject(call("GET", "/mobile/session", token, null, null)); }
    JSONArray history(String token) throws Exception {
        JSONArray rows = new JSONObject(call("GET", "/mobile/jobs", token, null, null)).getJSONArray("items");
        for (int i = 0; i < rows.length(); i++) {
            JSONObject item = rows.getJSONObject(i);
            taskId(item.getString("id"));
            item.getString("title");
            item.getString("state");
        }
        return rows;
    }

    JSONObject submit(String token, String id, String title, String name, byte[] file) throws Exception {
        validateDocument(title, name, file);
        String path = "/mobile/jobs/" + taskId(id) + "?title=" + URLEncoder.encode(title, "UTF-8")
                + "&filename=" + URLEncoder.encode(name, "UTF-8");
        return new JSONObject(call("PUT", path, token, "application/octet-stream", file));
    }

    String result(String token, String id) throws IOException {
        return call("GET", "/jobs/" + taskId(id) + "/result", token, null, null);
    }

    void push(String token, String device, boolean enable) throws Exception {
        call(enable ? "PUT" : "DELETE", "/mobile/push/device", token, "application/json",
                json(new JSONObject().put("platform", "android").put("token", device)));
    }

    void logout(String token) throws IOException { call("POST", "/mobile/logout", token, null, null); }

    static void validateDocument(String title, String name, byte[] file) throws CharacterCodingException {
        if (title.trim().isEmpty() || title.length() > 200 || name.length() > 200 || !name.matches("(?iu)[^/\\\\\\p{Cc}]+\\.(txt|md|markdown)")
                || file.length > MAX_FILE_BYTES) throw new IllegalArgumentException("Invalid document");
        String text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(file)).toString();
        if (text.indexOf(0) >= 0) throw new IllegalArgumentException("Invalid document text");
    }

    static byte[] read(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream sink = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (count > limit - sink.size()) throw new IOException("Size limit exceeded");
            sink.write(buffer, 0, count);
        }
        return sink.toByteArray();
    }

    static String digest(byte[] input) {
        try {
            StringBuilder hex = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(input))
                hex.append(String.format(Locale.ROOT, "%02x", b & 255));
            return hex.toString();
        } catch (NoSuchAlgorithmException missing) { throw new AssertionError(missing); }
    }

    private static byte[] json(JSONObject payload) { return payload.toString().getBytes(StandardCharsets.UTF_8); }

    static final class Failure extends IOException {
        final int status;
        Failure(int status) { super("HTTP " + status); this.status = status; }
    }

    private String call(String method, String path, String token, String type, byte[] data) throws IOException {
        HttpsURLConnection conn = (HttpsURLConnection) origin.resolve(path).toURL().openConnection();
        try {
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod(method);
            if (token != null) conn.setRequestProperty("Authorization", "Bearer " + token);
            if (data != null) {
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(data.length);
                conn.setRequestProperty("Content-Type", type);
                try (OutputStream out = conn.getOutputStream()) { out.write(data); }
            }
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) throw new Failure(status);
            try (InputStream input = conn.getInputStream()) {
                return new String(read(input, 4 * 1024 * 1024), StandardCharsets.UTF_8);
            }
        } finally { conn.disconnect(); }
    }
}
