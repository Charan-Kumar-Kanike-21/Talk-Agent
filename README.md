# Relay

Relay answers regular calls routed to a Twilio Voice number. Your friend calls by phone. The Android app and browser dashboard let you control the assistant and review calls. Your mobile carrier handles forwarding. Relay cannot take over a call already in progress on the SIM.

## Start here

Open **Setup.html** for setup steps and provider links. Open **Relay.html** for a standalone practice call or install **Relay.apk** on Android 8 or newer. Practice mode uses a 28-second Windows speech sample with a timed transcript. It never calls a phone. Its entries are local to the browser or WebView. The live agent uses the synthetic voice Marin by default.

For the included hosted deployment use the Render Blueprint in **render.yaml**. It provisions one paid, always-on service and a persistent disk. Enter provider keys only in the hosting dashboard. Keep the dashboard password private. This folder may sync with OneDrive, so keep actual keys, the live database and signing materials outside the project.

## Appearance and playback

Use the theme icon beside Settings to choose Dark, Light, or System. Relay starts in Dark and stores the selection locally for each dashboard address. System follows your device. Changing appearance during a call keeps the connection open.

While reviewing a recording, use Space to pause or play and the left and right arrows to skip five seconds. These shortcuts work when the page, play button, or playback slider has focus.

## Run on your own server

Install Node.js 24. Run the following in the project directory. Without live settings the server offers practice mode at http://127.0.0.1:3030.

```sh
npm ci --omit=dev --ignore-scripts
npm test
npm start
```

Use your host’s environment settings or an unshared .env file on a private server. See .env.example. Set RELAY_MODE to live, PUBLIC_URL to the exact HTTPS origin, TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN to the number’s owning account, OPENAI_API_KEY to the project key, DASHBOARD_PASSWORD to a random password of at least 16 characters, and OWNER_NAME to your spoken name. Set DATA_DIR to a private writable persistent directory. Render provides RENDER_EXTERNAL_URL automatically. If using a custom domain, set PUBLIC_URL explicitly and use that domain for both the dashboard and Twilio.

Run one instance. Relay keeps active sockets in memory, persists history and sign-ins in SQLite, and closes unfinished calls after a process restart. Select a region near the telephony service. Reverse proxy HTTPS on port 443 to the app. Preserve request paths, form fields and Twilio signature headers. Enable WebSocket upgrade for /media and turn off buffering for /api/events. Use appropriate read timeouts for long calls and streaming events. Support outbound HTTPS and WSS. Set HOST to 0.0.0.0 for a container behind a managed HTTPS proxy. GET /health reports the configured mode without testing credentials.

Set the number's incoming voice webhook to POST /voice/incoming and its call status webhook to POST /voice/status on that HTTPS origin. Use the default Twilio account Auth Token signature scheme. The app validates both form callbacks and WebSocket upgrades, and issues a separate one-use ticket for each media stream. Require authentication for Twilio recording media. The dashboard plays audio through an authenticated server route. Secrets are never embedded in the Android package or static HTML.

## Call behavior

- Every incoming number is eligible. A caller must press 1 during the AI and recording disclosure. Other digits or silence end the call. The app can decline during the notice.
- Automatic mode starts the agent after consent. In manual mode the server checks for Connect on one-second hold intervals for up to 30 seconds after consent. Tapping Connect during the notice records the owner's decision. It does not skip consent.
- The server starts both audio connections in parallel once approved. It uses 8 kHz G.711 mu-law in both directions. Short playback acknowledgments let Relay interrupt speech when the caller talks. A failed startup handshake is retried once within 12 seconds. A broken active session ends to avoid replaying a conversation.
- Disconnect stops audio immediately, requests that Twilio complete the call, checks provider state on failure, and retries. A failed confirmation leaves Retry disconnect visible. The caller can also hang up. MAX_MINUTES defaults to 30 per call.
- The dashboard reconnects to live events. Optional Android alerts poll for status every two seconds while enabled. See android/README.md. Battery saving can delay alerts.
- REALTIME_MODEL defaults to gpt-realtime-2.1, REALTIME_VOICE to marin and TRANSCRIPTION_MODEL to gpt-transcribe. Select models available in your account. Answer settings apply to new calls. The assistant can take messages and relay instructions. It has no tools to contact others or make appointments.

## Recordings and privacy

Twilio records both sides after consent when the agent starts. Phone audio goes to OpenAI for conversation and transcription. Recordings remain at Twilio and are fetched on demand. Text, caller ID, settings and session state persist in DATA_DIR/relay.sqlite. Check provider retention settings. Deleting audio at Twilio does not delete the transcript. To remove an individual call from the local database, stop Relay when idle and use a SQLite client to delete its row from calls by the Twilio Call SID. Also remove the corresponding recording in Twilio and manage any backups. Restart Relay afterward. Sessions expire after 30 days. To revoke all sessions, stop Relay, clear the sessions table and restart with a new dashboard password.

Recording and text may be delayed or incomplete if a provider fails, the caller hangs up during speech, or the agent is interrupted. The player uses approximate timestamps. Call entries without usable audio still show the available text. The lists omit callers who decline or leave before the agent starts.

## Checks and build

The Node tests simulate Twilio and OpenAI, including a local signed WebSocket handshake, dropped connections, overlapping speech, late callbacks and duplicate commands. No API key, paid service or real phone is used. Complete the two device checks in Setup.html before relying on call forwarding.

Edit public/ for the dashboard. Recreate the offline page with `node bundle.mjs`. Keep Relay.apk and Setup.html next to Relay.html. Android build instructions are in android/README.md. Android upgrades need the original private signing key or a fresh installation. The Manrope font license is provided in public/LICENSE.

Provider references include [Twilio Media Streams](https://www.twilio.com/docs/voice/media-streams), [recording callbacks](https://www.twilio.com/docs/voice/api/recording), [OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime-conversations), [Android call audio rules](https://developer.android.com/media/platform/sharing-audio-input) and [Render disks](https://render.com/docs/disks).
