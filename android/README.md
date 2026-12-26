# Relay for Android

The signed APK runs on Android 8 or newer with an up-to-date Android System WebView. The bundled practice dashboard works offline. Live conversations run on the deployed Relay server, so losing the dashboard connection does not end an active call.

Relay 1.1 opens in **Dark**. Choose **Light** or **System** on the dashboard to change the page, Android status bars and native settings together. **System** follows your phone’s current appearance. The app remembers separate choices for practice mode and each server. For live calls, deploy the updated dashboard on your server as well as installing the new APK.

## First use

1. Copy `Relay.apk` to your phone and open it. If prompted, allow installation from that file manager or browser. Tap **Install**, then **Open**.
2. Try the practice call. For live calls, open **Relay settings** using Android’s Back gesture or the dashboard’s server option. Enter your own Relay HTTPS origin, such as `https://calls.example.com`, and tap **Open**. Sign in on that dashboard. Clear the address and tap **Open** to return to practice.
3. For optional notifications, open **Relay settings** again, tap **Start call alerts**, and allow notifications. Tap the call notification to reach the dashboard, where you can connect or disconnect the agent. The persistent notification includes **Stop alerts**.

The notification service checks the server’s `/api/ring` endpoint every two seconds using your existing sign-in cookie. It follows no redirects. It backs off during outages and stops when authorization expires. Android power saving, network interruptions and notification settings can delay or suppress alerts. If Android stops the app or the phone restarts, reopen Relay and start alerts again. If timing matters, keep the dashboard open or use automatic connection. Ending alerts or closing the app leaves server calls running.

## Rebuild

Use Python 3.10+, JDK 17, Android SDK Platform 36 and Build Tools 36.0.0. The script uses AAPT2, D8, zipalign and apksigner directly. Set `JAVA_HOME` and `ANDROID_HOME` to your tool directories. Run the following from the project root, selecting a private location outside the project for the new signing key.

```text
python android/build.py --keystore ../relay.p12 --generate-key --out ../Relay.apk
```

Enter a strong password at the prompt. For unattended builds, set `RELAY_KEY_PASSWORD` through a secret manager. Keep the keystore and password private and backed up. For updates, increment `versionCode` in the manifest, reuse that same keystore and omit `--generate-key`. Android requires a matching signing key to install updates over an existing copy. A new key requires uninstalling the old copy first, which clears device settings and sign-in data.

The build verifies APK signatures, file alignment, archive integrity and every bundled dashboard file. It packages all public files in `public/`. Put neither credentials nor private recordings in that directory.

## Device checks

While playing a sample, switch between Dark, Light and System. Open the server settings and check the colors of the dialog, text field and system bars. With System selected, switch your phone’s dark appearance on or off. Check that playback continues and the controls remain readable.

Launch with networking disabled, connect a practice call, end it, then exercise playback and transcript viewing. Restore networking, sign in to a test server and enable alerts. Check a forwarded call while Relay is minimized. Verify that tapping the notification opens the controls, disconnect ends the caller’s session, and the notification clears. Test an expired login and recovery after a short network interruption.
