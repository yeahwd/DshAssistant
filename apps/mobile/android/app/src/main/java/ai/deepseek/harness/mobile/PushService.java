package ai.deepseek.harness.mobile;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.Manifest;
import android.content.pm.PackageManager;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.concurrent.TimeUnit;

/** Push data contains only a task identifier. Its owner and content are always checked with the worker. */
public final class PushService extends FirebaseMessagingService {
    @Override public void onNewToken(String unused) {
        if (new Vault(this).prefs.getBoolean("notices", false))
            schedule(this, "registration", null, ExistingWorkPolicy.REPLACE);
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        String id = message.getData().get("taskId");
        if (id != null && Workplace.taskLink("dsh-workplace://task/" + id) != null) schedule(this, "task:" + id, id, ExistingWorkPolicy.KEEP);
    }

    static void refreshRegistration(Context context) {
        schedule(context, "registration", null, ExistingWorkPolicy.KEEP);
    }

    private static void schedule(Context context, String name, String task, ExistingWorkPolicy policy) {
        Data.Builder input = new Data.Builder();
        if (task != null) input.putString("task", task);
        OneTimeWorkRequest job = new OneTimeWorkRequest.Builder(Delivery.class).setInputData(input.build()).build();
        WorkManager.getInstance(context).enqueueUniqueWork(name, policy, job);
    }

    public static final class Delivery extends Worker {
        public Delivery(Context context, WorkerParameters params) { super(context, params); }
        @Override public Result doWork() {
            Context context = getApplicationContext();
            Vault vault = new Vault(context);
            try {
                var account = vault.read();
                if (account == null || !vault.prefs.getBoolean("notices", false)) return Result.success();
                var api = new Workplace(account.getString("origin"));
                String token = account.getString("token");
                String id = getInputData().getString("task");
                if (id == null) {
                    String device = Tasks.await(FirebaseMessaging.getInstance().getToken(), 20, TimeUnit.SECONDS);
                    api.push(token, device, true);
                    return Result.success();
                }
                var history = api.history(token);
                for (int i = 0; i < history.length(); i++) {
                    if (id.equals(history.getJSONObject(i).getString("id"))) {
                        var latest = vault.read();
                        if (latest != null && token.equals(latest.getString("token")) && vault.prefs.getBoolean("notices", false))
                            show(context, id);
                        break;
                    }
                }
                return Result.success();
            } catch (Workplace.Failure failure) {
                return failure.status >= 500 && getRunAttemptCount() < 3 ? Result.retry() : Result.failure();
            } catch (Exception unavailable) { return getRunAttemptCount() < 3 ? Result.retry() : Result.failure(); }
        }
    }

    private static void show(Context context, String id) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        String channel = "tasks";
        manager.createNotificationChannel(new NotificationChannel(channel, context.getString(R.string.tasks), NotificationManager.IMPORTANCE_DEFAULT));
        Intent open = new Intent(context, MainActivity.class)
                .setAction(Intent.ACTION_VIEW).setData(Uri.parse("dsh-workplace://task/" + Workplace.taskId(id)));
        PendingIntent tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        var notice = new android.app.Notification.Builder(context, channel).setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle(context.getString(R.string.app_name)).setContentText(context.getString(R.string.task_updated))
                .setVisibility(android.app.Notification.VISIBILITY_PRIVATE).setContentIntent(tap).setAutoCancel(true).build();
        manager.notify(id, 1, notice);
    }
}
