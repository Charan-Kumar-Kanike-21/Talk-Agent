package app.relay.callassistant;

import android.app.*;
import android.content.*;
import android.os.IBinder;
import android.webkit.CookieManager;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import org.json.JSONArray;
import org.json.JSONObject;

/** The user's explicit, cancellable notification session has no provider credentials. */
public final class CallAlerts extends Service {
    static volatile boolean active;
    static final String OPEN = "relay.open";
    private static final String STOP = "relay.stop", CHANNEL = "incoming", TASK = "alerts";
    private static final int MONITOR = 78, RING = 79, SIGNIN = 80;
    private NotificationManager manager;
    private final ScheduledExecutorService queue = Executors.newSingleThreadScheduledExecutor();
    private volatile boolean finished;
    private String origin, last = "";
    private int errors;

    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onCreate() {
        super.onCreate();
        manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(TASK,"Alert service",NotificationManager.IMPORTANCE_LOW));
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"Forwarded calls",NotificationManager.IMPORTANCE_HIGH));
    }
    @Override public int onStartCommand(Intent cmd,int flags,int startId) {
        if (cmd==null || STOP.equals(cmd.getAction())) { stopSelf();return START_NOT_STICKY; }
        if (active) return START_NOT_STICKY;
        origin = getSharedPreferences(MainActivity.PREFS,MODE_PRIVATE).getString(MainActivity.ORIGIN,"");
        if (origin.isEmpty()) {stopSelf();return START_NOT_STICKY;}
        startForeground(MONITOR,monitor("Listening for forwarded calls"));
        active = true;
        manager.cancel(SIGNIN);
        queue.execute(this::check);
        return START_NOT_STICKY;
    }
    @Override public synchronized void onDestroy() {
        finished = true;
        active = false;
        queue.shutdownNow();
        manager.cancel(RING);
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
    private Notification.Builder base(String channel,String title,String text) {
        PendingIntent open = PendingIntent.getActivity(this,0,
            new Intent(this,MainActivity.class).setAction(OPEN),PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this,channel).setSmallIcon(R.drawable.signal)
            .setColor(0xff007967).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentTitle(title).setContentText(text).setContentIntent(open);
    }
    private Notification monitor(String text) {
        PendingIntent stop = PendingIntent.getService(this,2,
            new Intent(this,CallAlerts.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
        return base(TASK,"Relay call alerts",text).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null,"Stop alerts",stop).build()).build();
    }
    private synchronized void expired() {
        if (finished) return;
        manager.notify(SIGNIN,base(TASK,"Call alerts paused","Sign in and start alerts again.")
            .setAutoCancel(true).build());
        stopSelf();
    }
    private synchronized void update(JSONArray calls) {
        if (finished) return;
        if (errors>0) manager.notify(MONITOR,monitor("Listening for forwarded calls"));
        errors = 0;
        JSONObject next = null;
        for (int n=0;n<calls.length();n++) {
            JSONObject call = calls.optJSONObject(n);
            if (call==null || "ending".equals(call.optString("status"))) continue;
            if (next==null || "ringing".equals(call.optString("status"))) next = call;
        }
        if (next==null) { manager.cancel(RING);last="";return; }
        String key = next.optString("id");
        String status = next.optString("status");
        String title = "ringing".equals(status) ? "Incoming call" :
            ("connecting".equals(status) ? "Connecting your agent" : "Agent on a call");
        manager.notify(RING,base(CHANNEL,title,"Tap to open your call controls")
            .setOnlyAlertOnce(key.equals(last)).setCategory(Notification.CATEGORY_CALL)
            .setTimeoutAfter(15000).setOngoing(true).build());
        last = key;
    }
    private void check() {
        HttpsURLConnection conn = null;
        try {
            if (finished) return;
            String api = origin + "/api/ring";
            String cookie = CookieManager.getInstance().getCookie(api);
            if (cookie==null || cookie.isEmpty()) {expired();return;}
            conn = (HttpsURLConnection)new URL(api).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(4500);
            conn.setReadTimeout(4500);
            conn.setUseCaches(false);
            conn.setRequestProperty("Cookie",cookie);
            conn.setRequestProperty("Accept","application/json");
            int code = conn.getResponseCode();
            if (code==401 || code==403) {expired();return;}
            if (code!=200) throw new java.io.IOException();
            try (InputStream in = conn.getInputStream()) {
                ByteArrayOutputStream body = new ByteArrayOutputStream();
                byte[] buffer = new byte[2048];
                int size;
                while ((size=in.read(buffer))!=-1) {
                    if (body.size()+size>65536) throw new java.io.IOException();
                    body.write(buffer,0,size);
                }
                update(new JSONObject(body.toString("UTF-8")).getJSONArray("calls"));
            }
        } catch(Exception offline) {
            synchronized(this) {
                if (!finished && ++errors==1) manager.notify(MONITOR,monitor("Reconnecting to your server…"));
            }
        } finally { if (conn!=null) conn.disconnect(); }
        synchronized(this) {
            if (!finished) queue.schedule(this::check, Math.min(16, 2 << Math.min(errors,3)),TimeUnit.SECONDS);
        }
    }
}
