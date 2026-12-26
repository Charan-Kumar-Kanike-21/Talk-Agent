package app.relay.callassistant;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Canvas;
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
    private EditText address;
    private String origin;
    private String theme;
    private boolean dark;
    private int headerColor;
    private boolean visible;
    private boolean launchWhenVisible;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        origin = getSharedPreferences(PREFS, MODE_PRIVATE).getString(ORIGIN, "");
        host = new FrameLayout(this) {
            @Override protected void onDraw(Canvas canvas) {
                super.onDraw(canvas);
                if (getPaddingTop()>0) {
                    canvas.save();
                    canvas.clipRect(0,0,getWidth(),getPaddingTop());
                    canvas.drawColor(headerColor);
                    canvas.restore();
                }
            }
        };
        host.setWillNotDraw(false);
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
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0,this::handleBack);
        }
        setContentView(host);
        showPage();
    }

    private boolean systemDark() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
    }
    private int dialogStyle() { return dark ? R.style.RelayDarkDialog : R.style.RelayLightDialog; }
    private void applyTheme() {
        boolean previous = dark;
        dark = "system".equals(theme) ? systemDark() : !"light".equals(theme);
        int bg = getColor(dark ? R.color.background_dark : R.color.background_light);
        headerColor = getColor(dark ? R.color.header_dark : R.color.header_light);
        host.setBackgroundColor(bg);
        page.setBackgroundColor(bg);
        Window window = getWindow();
        // On Android 15+ system bars show the host's background through the insets.
        if (Build.VERSION.SDK_INT < 35) {
            window.setStatusBarColor(headerColor);
            window.setNavigationBarColor(bg);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            host.post(() -> {
                WindowInsetsController bars = host.getWindowInsetsController();
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                if (bars != null) bars.setSystemBarsAppearance(dark ? 0 : mask, mask);
            });
        } else {
            View decor = window.getDecorView();
            int mask = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            int flags = decor.getSystemUiVisibility() & ~mask;
            decor.setSystemUiVisibility(dark ? flags : flags | mask);
        }
        if (previous!=dark && settings!=null && settings.isShowing()) {
            String pending = address.getText().toString();
            int selection = address.getSelectionStart();
            boolean editing = address.hasFocus();
            settings.dismiss();
            openSettings();
            address.setText(pending);
            if (editing) address.requestFocus();
            if (selection>=0) address.setSelection(Math.min(pending.length(),selection));
        }
    }
    private void shareSystemTheme() {
        if (page==null || !currentDashboard(page)) return;
        // The only information passed to the page is the system color scheme.
        page.evaluateJavascript("window.dispatchEvent(new CustomEvent('relay-system-theme',{detail:'" +
            (systemDark() ? "dark" : "light") + "'}))",null);
    }
    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if ("system".equals(theme)) applyTheme();
        shareSystemTheme();
    }
    private boolean currentDashboard(WebView view) {
        if (view!=page || view.getUrl()==null) return false;
        Uri url = Uri.parse(view.getUrl());
        if (origin.isEmpty()) return DEMO.equals(url.buildUpon().fragment(null).build().toString());
        return "https".equalsIgnoreCase(url.getScheme()) &&
            origin.equals(validateOrigin("https://" + url.getEncodedAuthority()));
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
        theme = getSharedPreferences(PREFS, MODE_PRIVATE).getString("theme:"+origin,"dark");
        applyTheme();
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
        config.setUserAgentString(config.getUserAgentString()+" RelayAndroid/1.1");
        CookieManager.getInstance().setAcceptThirdPartyCookies(page,false);
        if (demo) page.addJavascriptInterface(new LocalSettings(),"RelayApp");
        page.setWebChromeClient(new WebChromeClient());
        page.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView w,String url) {
                if (w==page) shareSystemTheme();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req) {
                Uri dest = req.getUrl();
                if ("relayapp".equalsIgnoreCase(dest.getScheme())) {
                    if (!req.isForMainFrame() || !currentDashboard(w)) return true;
                    switch (dest.toString()) {
                        case "relayapp://settings": openSettings(); break;
                        case "relayapp://theme/light":
                        case "relayapp://theme/dark":
                        case "relayapp://theme/system":
                            String next = dest.getLastPathSegment();
                            if (!next.equals(theme)) {
                                theme = next;
                                getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                                    .putString("theme:"+origin,theme).apply();
                                applyTheme();
                            }
                            break;
                    }
                    // Consume even invalid commands. Never navigate to a custom URI.
                    return true;
                }
                if (demo) return !DEMO.equals(dest.buildUpon().fragment(null).build().toString());
                if (!"https".equalsIgnoreCase(dest.getScheme())) return true;
                String target = validateOrigin("https://" + dest.getEncodedAuthority());
                return !trusted.equals(target);
            }
            @Override public void onReceivedError(WebView w,WebResourceRequest req,WebResourceError error) {
                if (!req.isForMainFrame() || w!=page || isFinishing() || isDestroyed()) return;
                new AlertDialog.Builder(MainActivity.this,dialogStyle())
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
    private TextView copy(Context context,String s) {
        TextView v = new TextView(context);
        v.setText(s);
        v.setTextColor(dark ? Color.rgb(231,241,249) : Color.rgb(19,36,64));
        v.setTextSize(15);
        v.setPadding(0,dp(8),0,dp(8));
        return v;
    }
    private void openSettings() {
        if (isFinishing() || isDestroyed() || (settings!=null && settings.isShowing())) return;
        AlertDialog.Builder builder = new AlertDialog.Builder(this,dialogStyle());
        Context context = builder.getContext();
        ScrollView scroll = new ScrollView(context);
        LinearLayout pane = new LinearLayout(context);
        pane.setOrientation(LinearLayout.VERTICAL);
        pane.setPadding(dp(24),dp(8),dp(24),dp(4));
        pane.addView(copy(context,"Use your own Relay server for live calls. Enter its HTTPS address and sign in on the dashboard."));
        EditText editor = address = new EditText(context);
        editor.setSingleLine();
        editor.setHint("https://calls.example.com");
        editor.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        editor.setText(origin);
        pane.addView(editor);
        pane.addView(copy(context,"Only use a server you trust. Leave this field empty to return to practice mode."));
        if (!origin.isEmpty()) {
            Button alerts = new Button(context);
            boolean watching = CallAlerts.active;
            alerts.setText(watching ? "Stop call alerts" : "Start call alerts");
            alerts.setOnClickListener(v -> {
                settings.dismiss();
                if (watching) stopAlerts();
                else requestAlerts();
            });
            pane.addView(alerts);
            pane.addView(copy(context,"After signing in, turn on alerts to check for calls while Relay is in the background. This uses data and battery. Tap an alert to open the call controls."));
        }
        scroll.addView(pane);
        settings = builder.setTitle("Relay settings")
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
