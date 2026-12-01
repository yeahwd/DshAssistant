package ai.deepseek.harness.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.text.InputType;
import android.view.View;
import android.view.WindowManager;
import android.widget.*;
import androidx.core.content.FileProvider;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;

/** Native client for a configured HTTPS workplace. Private screens are rebuilt after foreground authorization. */
public final class MainActivity extends Activity {
    private static final int OPEN = 1, NOTIFICATION_PERMISSION = 2;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Vault vault;
    private JSONObject account;
    private Workplace api;
    private int generation;
    private boolean visible, submitting;
    private String link, fileName, draftTitle = "";
    private byte[] attachment;
    private Uri incoming;
    private JSONArray history;
    private LinearLayout body;
    private TextView message;
    private EditText titleField;
    private String resultId;
    private AlertDialog decision;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        vault = new Vault(this);
        consume(getIntent());
    }

    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        consume(intent);
        if (visible) restore();
    }

    private void consume(Intent intent) {
        if (Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null)
            link = Workplace.taskLink(intent.getDataString());
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Object extra = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (extra instanceof Uri && readable((Uri)extra)) incoming = (Uri)extra;
        }
    }

    private boolean readable(Uri uri) {
        return uri != null && "content".equals(uri.getScheme()) && !((getPackageName() + ".files").equals(uri.getAuthority()));
    }

    @Override public void onStart() {
        super.onStart();
        visible = true;
        restore();
    }

    @Override public void onStop() {
        super.onStop();
        visible = false;
        generation++;
        if (titleField != null) draftTitle = titleField.getText().toString();
        if (decision != null) decision.dismiss();
        titleField = null;
        account = null;
        history = null;
        if (body != null) body.removeAllViews();
    }

    @Override public void onDestroy() { io.shutdown(); super.onDestroy(); }

    private interface Job<T> { T run() throws Exception; }

    private <T> void work(Job<T> job, Consumer<T> done, Consumer<Exception> failed) {
        int request = generation;
        io.execute(() -> {
            try {
                T result = job.run();
                runOnUiThread(() -> { if (visible && request == generation) done.accept(result); });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (!visible || request != generation) return;
                    if (error instanceof Workplace.Failure && ((Workplace.Failure)error).status == 401 && account != null)
                        forget(R.string.revoked);
                    else failed.accept(error);
                });
            }
        });
    }

    private void screen(int heading) {
        titleField = null;
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        body.setPadding(pad, pad, pad, pad);
        scroll.addView(body);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(scroll);
        TextView h = label(getString(heading));
        h.setTextAppearance(android.R.style.TextAppearance_Material_Headline);
        message = label("");
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
    }

    private TextView label(String text) {
        TextView item = new TextView(this);
        item.setText(text);
        item.setTextIsSelectable(true);
        body.addView(item);
        return item;
    }

    private EditText field(int hint, int type) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setSingleLine(true);
        input.setInputType(type);
        body.addView(input);
        return input;
    }

    private Button action(String text, Runnable run) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setOnClickListener(v -> run.run());
        body.addView(button);
        return button;
    }

    private void restore() {
        generation++;
        submitting = false;
        if (titleField != null) draftTitle = titleField.getText().toString();
        screen(R.string.app_name);
        message.setText(R.string.checking);
        try {
            account = vault.read();
            if (account == null) { login(0); return; }
            api = new Workplace(account.getString("origin"));
            JSONObject expected = account;
            Workplace target = api;
            String token = expected.getString("token");
            work(() -> {
                JSONObject who;
                try { who = target.session(token); }
                catch (Workplace.Failure denied) {
                    if (denied.status == 403) throw new Workplace.Failure(401);
                    throw denied;
                }
                if (!who.getString("user").equals(expected.getString("user")) || !who.getString("org").equals(expected.getString("org")))
                    throw new Workplace.Failure(401);
                return target.history(token);
            }, rows -> {
                history = rows;
                if (vault.prefs.getBoolean("notices", false) && !FirebaseApp.getApps(this).isEmpty())
                    PushService.refreshRegistration(this);
                String pending = vault.prefs.getString("requestId", null);
                if (pending != null && owns(pending)) {
                    vault.prefs.edit().remove("requestHash").remove("requestId").apply();
                    attachment = null;
                    fileName = null;
                    draftTitle = "";
                }
                String requested = link != null ? link : resultId;
                link = null;
                if (incoming != null) {
                    Uri input = incoming;
                    incoming = null;
                    home();
                    loadFile(input);
                } else if (requested != null && owns(requested)) openTask(requested);
                else {
                    resultId = null;
                    home();
                    if (requested != null) message.setText(R.string.result_unavailable);
                }
            }, err -> {
                message.setText(R.string.connection);
                action(getString(R.string.retry), this::restore);
                action(getString(R.string.logout), this::signOut);
            });
        } catch (Exception unusable) { forget(R.string.credential_lost); }
    }

    private void login(int notice) {
        generation++;
        account = null;
        screen(R.string.login);
        if (notice != 0) message.setText(notice);
        EditText origin = field(R.string.origin, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        EditText user = field(R.string.user, InputType.TYPE_CLASS_TEXT);
        EditText key = field(R.string.key, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        key.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        Button button = action(getString(R.string.login), () -> {});
        button.setOnClickListener(v -> {
            Workplace target;
            try { target = new Workplace(origin.getText().toString()); }
            catch (IllegalArgumentException invalid) { message.setText(R.string.invalid_origin); return; }
            String name = user.getText().toString().trim(), secret = key.getText().toString();
            key.setText("");
            button.setEnabled(false);
            int attempt = generation;
            work(() -> target.loginForDevice(name, secret, session -> {
                var retained = new java.util.concurrent.CompletableFuture<Boolean>();
                runOnUiThread(() -> {
                    if (!visible || attempt != generation) { retained.complete(false); return; }
                    try {
                        vault.save(session);
                        retained.complete(true);
                    } catch (Exception failure) { retained.completeExceptionally(failure); }
                });
                return retained.join();
            }), saved -> { if (saved) restore(); }, error -> {
                message.setText(error instanceof java.util.concurrent.CompletionException ? R.string.credential_lost : R.string.login_failed);
                button.setEnabled(true);
            });
        });
    }

    private boolean owns(String id) {
        for (int i = 0; history != null && i < history.length(); i++)
            if (id.equals(history.optJSONObject(i).optString("id"))) return true;
        return false;
    }

    private void home() {
        resultId = null;
        screen(R.string.tasks);
        label(account.optString("org") + " / " + account.optString("user"));
        titleField = field(R.string.task_title, InputType.TYPE_CLASS_TEXT);
        titleField.setText(draftTitle);
        action(getString(R.string.choose_file), () -> {
            Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"text/plain", "text/markdown", "text/x-markdown"});
            startActivityForResult(picker, OPEN);
        });
        label(fileName == null ? getString(R.string.no_file) : fileName);
        action(getString(R.string.review), this::review);
        label(getString(R.string.history));
        if (history.length() == 0) label(getString(R.string.empty));
        for (int i = 0; i < history.length(); i++) {
            JSONObject item = history.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id");
            String state = item.optString("state");
            String text = item.optString("title") + " · " + getString(stateLabel(state));
            action(text, () -> openTask(id));
        }
        action(getString(R.string.refresh), this::restore);
        if (FirebaseApp.getApps(this).isEmpty()) label(getString(R.string.push_unconfigured));
        else action(getString(vault.prefs.getBoolean("notices", false) ? R.string.disable_push : R.string.enable_push), this::togglePush);
        action(getString(R.string.logout), this::signOut);
    }

    private static int stateLabel(String state) {
        switch (state) {
            case "queued": return R.string.queued;
            case "starting": case "running": case "settling": return R.string.running;
            case "succeeded": return R.string.done;
            case "cancelled": return R.string.cancelled;
            case "review": return R.string.needs_review;
            default: return R.string.unknown;
        }
    }

    @Override protected void onActivityResult(int request, int status, Intent data) {
        super.onActivityResult(request, status, data);
        if (request == OPEN && status == RESULT_OK && data != null && readable(data.getData())) {
            incoming = data.getData();
            if (visible) restore();
        }
    }

    private void loadFile(Uri uri) {
        work(() -> {
            String name;
            try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (cursor == null || !cursor.moveToFirst()) throw new IllegalArgumentException("Missing filename");
                name = cursor.getString(0);
            }
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                if (input == null || name == null) throw new IllegalArgumentException("Unreadable file");
                byte[] bytes = Workplace.read(input, Workplace.MAX_FILE_BYTES);
                Workplace.validateDocument("file", name, bytes);
                return new android.util.Pair<>(name, bytes);
            }
        }, pair -> {
            if (titleField != null) draftTitle = titleField.getText().toString();
            fileName = pair.first;
            attachment = pair.second;
            home();
        }, error -> message.setText(R.string.bad_file));
    }

    private void review() {
        if (submitting) return;
        String title = titleField.getText().toString().trim();
        if (attachment == null || title.isEmpty() || title.length() > 200) { message.setText(R.string.bad_file); return; }
        draftTitle = title;
        String detail = getString(R.string.confirm_text, account.optString("org"), account.optString("user"), title, fileName, attachment.length);
        decision = new AlertDialog.Builder(this).setTitle(R.string.review).setMessage(detail).setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.submit, (dialog, ignored) -> submit(title)).show();
    }

    private void submit(String title) {
        if (submitting || account == null) return;
        final String name = fileName;
        final byte[] file = attachment;
        String fingerprint = Workplace.digest((title + "\0" + name + "\0" + Workplace.digest(file)).getBytes(StandardCharsets.UTF_8));
        final String id;
        if (fingerprint.equals(vault.prefs.getString("requestHash", null))) id = vault.prefs.getString("requestId", "");
        else {
            id = UUID.randomUUID().toString();
            try { Vault.write(vault.prefs.edit().putString("requestHash", fingerprint).putString("requestId", id)); }
            catch (Exception error) { message.setText(R.string.credential_lost); return; }
        }
        Workplace target = api;
        String token = account.optString("token");
        submitting = true;
        message.setText(R.string.submitting);
        work(() -> target.submit(token, id, title, name, file), receipt -> {
            submitting = false;
            vault.prefs.edit().remove("requestHash").remove("requestId").apply();
            attachment = null;
            fileName = null;
            draftTitle = "";
            titleField = null;
            restore();
        }, error -> {
            submitting = false;
            message.setText(error instanceof Workplace.Failure && ((Workplace.Failure)error).status < 500
                    ? R.string.rejected : R.string.uncertain);
        });
    }

    private void openTask(String id) {
        for (int i = 0; history != null && i < history.length(); i++) {
            JSONObject item = history.optJSONObject(i);
            if (item == null || !id.equals(item.optString("id"))) continue;
            String state = item.optString("state");
            if ("succeeded".equals(state)) { openResult(id); return; }
            if (titleField != null) draftTitle = titleField.getText().toString();
            resultId = id;
            screen(R.string.tasks);
            label(item.optString("title"));
            label(getString(stateLabel(state)));
            action(getString(R.string.refresh), this::restore);
            action(getString(R.string.tasks), this::restoreHome);
            return;
        }
    }

    private void openResult(String id) {
        if (titleField != null) draftTitle = titleField.getText().toString();
        generation++;
        resultId = id;
        screen(R.string.result);
        message.setText(R.string.checking);
        Workplace target = api;
        String token = account.optString("token");
        work(() -> target.result(token, id), text -> {
            message.setText("");
            label(text);
            action(getString(R.string.share), () -> share(id));
            action(getString(R.string.tasks), this::restoreHome);
        }, error -> {
            resultId = null;
            message.setText(R.string.result_unavailable);
            action(getString(R.string.tasks), this::restoreHome);
        });
    }

    private void restoreHome() { resultId = null; restore(); }

    private void share(String id) {
        Workplace target = api;
        String token = account.optString("token");
        work(() -> target.result(token, id), current -> {
            try {
                File dir = new File(getCacheDir(), "results");
                Files.createDirectories(dir.toPath());
                File file = new File(dir, Workplace.taskId(id) + ".txt");
                Files.write(file.toPath(), current.getBytes(StandardCharsets.UTF_8));
                Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".files", file);
                Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_STREAM, uri)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                send.setClipData(ClipData.newRawUri(null, uri));
                startActivity(Intent.createChooser(send, getString(R.string.share)));
            } catch (Exception error) { message.setText(R.string.share_failed); }
        }, error -> { restoreHome(); });
    }

    private void togglePush() {
        boolean enable = !vault.prefs.getBoolean("notices", false);
        if (enable && Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_PERMISSION);
        } else updatePush(enable);
    }

    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] result) {
        super.onRequestPermissionsResult(request, permissions, result);
        if (request != NOTIFICATION_PERMISSION || account == null) return;
        if (result.length > 0 && result[0] == PackageManager.PERMISSION_GRANTED) updatePush(true);
        else message.setText(R.string.push_denied);
    }

    private void updatePush(boolean enable) {
        Workplace target = api;
        String token = account.optString("token");
        work(() -> {
            String device = Tasks.await(FirebaseMessaging.getInstance().getToken(), 20, TimeUnit.SECONDS);
            target.push(token, device, enable);
            return device;
        }, device -> {
            vault.prefs.edit().putBoolean("notices", enable).apply();
            restore();
        }, error -> message.setText(R.string.push_failed));
    }

    private void signOut() {
        if (account == null) return;
        Workplace target = api;
        String token = account.optString("token");
        forget(R.string.signed_out);
        work(() -> { target.logout(token); return true; }, done -> {}, error -> message.setText(R.string.logout_uncertain));
    }

    private void forget(int reason) {
        generation++;
        account = null;
        api = null;
        incoming = null;
        attachment = null;
        fileName = null;
        link = null;
        resultId = null;
        draftTitle = "";
        history = null;
        try { vault.forget(); }
        catch (Exception storageError) { reason = R.string.credential_lost; }
        login(reason);
    }
}
