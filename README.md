# Drift (Android)

Procedural ambient music that follows you through a world map. This repo wraps the Drift page in a small Android app and plays the sound engine natively instead of through the browser.

```
web page (index.html, in a WebView)         native engine (C++), played through Oboe
  the map, the editor, the tour      -->      same DSP code as the WebAssembly build
  the conductor (engine2.js) decides          drift.cpp  +  drift_core.cpp (event queue)
  what to play and when                       drift_jni.cpp (audio stream + bridge)
```

The page finds `window.DriftNative` (added by `MainActivity`) and uses it instead of an AudioWorklet. Without it, the same page runs in a normal browser.

## Getting the app onto the phone

Every push to `main` builds an APK on GitHub (Actions tab). Each build is also attached to a **Release**:

1. On the phone, open this repo on github.com, go to **Releases**, and open the newest build.
2. Tap the `.apk` under *Assets* to download it.
3. Open the downloaded file. Android will ask to allow installs from your browser (or Files app): allow it, then install.

Builds are signed with the same key every time (`signing/drift-sideload.jks`), so a new build installs over the old one and keeps your saved world. That key is committed on purpose for sideloading from a private repo; a Play Store release should get its own key.

## Changing things

| to change | edit | then |
|---|---|---|
| the page, the map, the conductor | `web-src/page2.html`, `engine2.js`, `ui2.js` | `tools/build-web.sh`, commit |
| the sound engine | `web-src/head.cpp`, `tail.cpp` | `tools/build-web.sh`, commit |
| the Android shell or native audio | `app/src/main/java/...`, `app/src/main/cpp/drift_core.cpp`, `drift_jni.cpp` | commit |

`tools/build-web.sh` needs `clang` and `python3`; it rebuilds `app/src/main/assets/index.html` and `app/src/main/cpp/drift.cpp`.

## Notes

- Audio runs in a power-saving Oboe stream (larger buffers, fewer missed deadlines) at 48 kHz; the system converts if the hardware differs.
- The page's dropout line shows Oboe's underrun counter; `info()` on the bridge (included in the page's diagnostics report) lists the stream settings.
- Playing while the screen is off or the app is in the background is not handled yet (that needs a foreground service with a notification).
