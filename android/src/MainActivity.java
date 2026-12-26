package app.relay.callassistant;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.webkit.*;
import android.widget.*;

import java.net.URI;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final String DEMO = "file:///android_asset/index.html";
    static final String PREFS = "relay", ORIGIN = "origin";
    private static final int ACCESS = 12;
    private FrameLayout host;
    private WebView page;
    private AlertDialog settings;
    private String origin;
    private boolean visible;
    private boolean launchWhenVisible;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        origin = getSharedPreferences(PREFS, MODE_PRIVATE).getString(ORIGIN, "");
        host = new FrameLayout(this);
        host.setBackgroundColor(Color.rgb(246,247,250));
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
            host.setOnApplyWindowInsetsListener((v, system) -> {
                Insets pad = system.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(pad.left,pad.top,pad.right,pad.bottom);
                return WindowInsets.CONSUMED;
            });
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            host.post(() -> {
                WindowInsetsController bars = host.getWindowInsetsController();
                if (bars != null) bars.setSystemBarsAppearance(light,light);
            });
        } else {
            w.setStatusBarColor(Color.rgb(246,247,250));
            w.setNavigationBarColor(Color.rgb(246,247,250));
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR |
                View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::handleBack);
        }
        setContentView(host);
        showPage();
    }

    private static String validateOrigin(String raw) {
        try {
            URI u = new URI(raw.trim());
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost()==null ||
                u.getUserInfo()!=null || u.getRawQuery()!=null || u.getRawFragment()!=null ||
                !(u.getRawPath().isEmpty() || "/".equals(u.getRawPath())) ||
                u.getPort()==0 || u.getPort()>65535 || u.getHost().endsWith(".")) return null;
            return "https://" + u.getHost().toLowerCase(Locale.ROOT) +
                (u.getPort()==-1 || u.getPort()==443 ? "" : ":"+u.getPort());
        } catch (Exception malformed) { return null; }
    }

    private void showPage() {
        if (page!=null) { host.removeView(page); page.destroy(); }
        page = new WebView(this);
        final boolean demo = origin.isEmpty();
        final String trusted = origin;
        WebSettings config = page.getSettings();
        config.setJavaScriptEnabled(true);
        config.setDomStorageEnabled(true);
        config.setAllowFileAccess(false); // Android's packaged assets are still available.
        config.setAllowContentAccess(false);
        config.setAllowUniversalAccessFromFileURLs(false);
        config.setAllowFileAccessFromFileURLs(false);
        config.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        config.setUserAgentString(config.getUserAgentString()+" RelayAndroid/1.0");
        CookieManager.getInstance().setAcceptThirdPartyCookies(page,false);
        if (demo) page.addJavascriptInterface(new LocalSettings(),"RelayApp");
        page.setWebChromeClient(new WebChromeClient());
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req) {
                Uri dest = req.getUrl();
                if ("relayapp://settings".equals(dest.toString()) && req.isForMainFrame()) {
                    openSettings();
                    return true;
                }
                if (demo) return !DEMO.equals(dest.buildUpon().fragment(null).build().toString());
                if (!"https".equalsIgnoreCase(dest.getScheme())) return true;
                String target = validateOrigin("https://" + dest.getEncodedAuthority());
                return !trusted.equals(target);
            }
            @Override public void onReceivedError(WebView w,WebResourceRequest req,WebResourceError error) {
                if (!req.isForMainFrame() || w!=page || isFinishing() || isDestroyed()) return;
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle("Relay is offline")
                    .setMessage("Check your connection and server address. Calls already running on the server can continue.")
                    .setPositiveButton("Retry",(d,b)->showPage())
                    .setNegativeButton("Settings",(d,b)->openSettings()).show();
            }
        });
        host.addView(page);
        page.loadUrl(demo ? DEMO : origin+"/");
    }

    public final class LocalSettings {
        @JavascriptInterface public void openSettings() {
            runOnUiThread(() -> { if (origin.isEmpty()) MainActivity.this.openSettings(); });
        }
    }

    private void handleBack() {
        if (page.canGoBack()) page.goBack();
        else openSettings();
    }
    @Override public void onBackPressed() { handleBack(); }
    @Override protected void onResume() {
        super.onResume();
        visible = true;
        if (launchWhenVisible) startAlerts();
    }
    @Override protected void onPause() {
        visible = false;
        CookieManager.getInstance().flush();
        super.onPause();
    }
    @Override protected void onDestroy() {
        if (settings!=null) settings.dismiss();
        if (page!=null) { host.removeView(page); page.destroy(); }
        super.onDestroy();
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (settings!=null) settings.dismiss();
        if (!origin.isEmpty() && CallAlerts.OPEN.equals(intent.getAction())) page.loadUrl(origin+"/");
    }

    private int dp(int n) {return Math.round(n * getResources().getDisplayMetrics().density);}
    private TextView copy(String s) {
        TextView v = new TextView(this);
        v.setText(s);
        v.setTextColor(Color.rgb(19,36,64));
        v.setTextSize(15);
        v.setPadding(0,dp(8),0,dp(8));
        return v;
    }
    private void openSettings() {
        if (isFinishing() || isDestroyed() || (settings!=null && settings.isShowing())) return;
        ScrollView scroll = new ScrollView(this);
        LinearLayout pane = new LinearLayout(this);
        pane.setOrientation(LinearLayout.VERTICAL);
        pane.setPadding(dp(24),dp(8),dp(24),dp(4));
        pane.addView(copy("Use your own Relay server for live calls. Enter its HTTPS address and sign in on the dashboard."));
        EditText editor = new EditText(this);
        editor.setSingleLine();
        editor.setHint("https://calls.example.com");
        editor.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        editor.setText(origin);
        pane.addView(editor);
        pane.addView(copy("Only use a server you trust. Leave this field empty to return to practice mode."));
        if (!origin.isEmpty()) {
            Button alerts = new Button(this);
            boolean watching = CallAlerts.active;
            alerts.setText(watching ? "Stop call alerts" : "Start call alerts");
            alerts.setOnClickListener(v -> {
                settings.dismiss();
                if (watching) stopAlerts();
                else requestAlerts();
            });
            pane.addView(alerts);
            pane.addView(copy("After signing in, turn on alerts to check for calls while Relay is in the background. This uses data and battery. Tap an alert to open the call controls."));
        }
        scroll.addView(pane);
        settings = new AlertDialog.Builder(this).setTitle("Relay settings")
            .setView(scroll).setNegativeButton("Close",null)
            .setNeutralButton("Minimize",(d,b)->moveTaskToBack(true))
            .setPositiveButton("Open",null).create();
        settings.show();
        settings.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String value = editor.getText().toString().trim();
            String next = value.isEmpty() ? "" : validateOrigin(value);
            if (next==null) { editor.setError("Use the base HTTPS address without a path.");return; }
            settings.dismiss();
            if (!next.equals(origin)) {
                stopAlerts();
                getSharedPreferences(PREFS,MODE_PRIVATE).edit().putString(ORIGIN,next).apply();
                origin = next;
            }
            showPage();
        });
    }

    private void requestAlerts() {
        if (Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},ACCESS);
        } else startAlerts();
    }
    @Override public void onRequestPermissionsResult(int request,String[] names,int[] results) {
        super.onRequestPermissionsResult(request,names,results);
        if (request!=ACCESS) return;
        if (results.length>0 && results[0]==PackageManager.PERMISSION_GRANTED) startAlerts();
        else notice("Enable notifications in Android settings to receive call alerts.");
    }
    private void startAlerts() {
        if (!visible) { launchWhenVisible = true; return; }
        launchWhenVisible = false;
        if (origin.isEmpty() || CookieManager.getInstance().getCookie(origin+"/api/ring")==null) {
            notice("Sign in to Relay first, then start alerts again."); return;
        }
        if (!getSystemService(NotificationManager.class).areNotificationsEnabled()) {
            notice("Enable notifications in Android settings first."); return;
        }
        try { startForegroundService(new Intent(this,CallAlerts.class)); }
        catch (RuntimeException denied) { notice("Android could not start call alerts. Keep the dashboard open."); }
    }
    private void stopAlerts() {
        launchWhenVisible = false;
        stopService(new Intent(this,CallAlerts.class));
    }
    private void notice(String text) { Toast.makeText(this,text,Toast.LENGTH_LONG).show(); }
}
