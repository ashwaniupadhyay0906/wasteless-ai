# Android app (Trusted Web Activity)

WasteLess AI is an installable PWA. To publish it on Google Play as a full-screen app:

1. Deploy with an `https://` `PUBLIC_URL`.
2. Install Bubblewrap: `npm i -g @bubblewrap/cli`, then
   `bubblewrap init --manifest https://your-domain/api/public/manifest` and `bubblewrap build`.
3. Copy the SHA-256 fingerprint of your signing key (`bubblewrap fingerprint`) and set on the server:
   `ANDROID_PACKAGE=com.yourorg.wasteless` and `ANDROID_SHA256=AA:BB:…`.
   The server then answers `/.well-known/assetlinks.json`, so Android opens the app without a browser bar.
4. Upload the generated `.aab` in the Play Console.

Push notifications, offline daily logs, camera (delivery photos) and location (live tracking) work inside the app.
