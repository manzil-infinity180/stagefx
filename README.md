# StageFX

Real-time, gesture-triggered camera effects for video calls. Put your palms together under your chin and vanish into crows, lightning, a glitch, ash or a teleport beam; do it again and they fly back and re-form you. Everything runs locally in the browser: no frame, mask or landmark ever leaves the machine.

Inspired by a viral "vanish into crows" clip. Strict TypeScript, WebGL2 and MediaPipe, no server.

**▶ Try it live: https://stagefx.pages.dev** (Chrome on a laptop; allow the camera, step out of frame for ~4 s, then palms together under your chin). To use it in Google Meet, see [Use it in Google Meet](#use-it-in-google-meet).

**Status:** five effects (crows, storm, glitch, ash, teleport) with sound, a demo page and a Google Meet extension. More effects and a desktop app (for native Zoom/Teams) are planned.

## Play with it

You need Node 22+ and Google Chrome.

```bash
git clone https://github.com/manzil-infinity180/stagefx && cd stagefx
npm install
npm run dev          # demo page: http://127.0.0.1:8123
npm run build:ext    # Meet extension: dist/extension
```

**Getting StageFX into a video call.** Chrome keeps tabs apart, so the demo page can't change what Meet sees. There are two ways in:

| | **Chrome extension** (included) | **Virtual camera app** (no extension) |
|---|---|---|
| How | Runs StageFX inside the Meet tab and adds "StageFX Camera" to Meet's camera list | Install [OBS](https://obsproject.com) (free), capture the StageFX demo window, click "Start Virtual Camera" |
| Setup | About 1 minute, once: Load unpacked | Install OBS, set up the scene and crop the window |
| Works in | Google Meet in Chrome | Any app: Meet, Zoom, Teams desktop, Slack |
| Sound to the call | Built in | Needs extra audio routing (a virtual audio device) |
| Panel and keys | Inside Meet | In a separate window; you have to switch to it |
| Quality | Direct, no added delay | Screen capture adds some delay and blur |

**Extension:** see [Use it in Google Meet](#use-it-in-google-meet) below.

**OBS (any app):** run the demo (`npm run dev`), click Start camera, press `M` so the preview isn't mirrored. In OBS: Sources → + → Window Capture → the Chrome window with the demo; crop to the video (Alt-drag the edges); then **Start Virtual Camera**. In Zoom/Teams/Meet pick **OBS Virtual Camera**. Control the effects with gestures, or click the demo window and use the keys.

## Try it

```bash
npm install
npm run dev            # http://127.0.0.1:8123
```

Click **Start camera**, then **step out of frame for ~4 s** so StageFX learns the empty room. Come back and:

| Do this (hold ~½ s) | Effect |
|---|---|
| 🙏 palms together at your chest | the **armed** effect (default: crows). Again = come back |
| ✌️ V sign held up **beside** your body | storm |
| 🤘 rock sign held up **beside** your body | glitch |

One-hand signs only count beside the body and below your nose. In front of your chest they read as "palms together", and near your face they are ignored (that is what stops a hand on the chin from triggering anything).

Keys on the demo page (click the page first): `1` crows · `2` storm · `3` glitch · `4` ash · `5` teleport (same key again brings you back) · `0` panic (plain camera; again, or any effect key = effects back on) · `B` re-learn room · `M` mirror the preview · `S` sound · `D` debug (hand skeletons, face box, fps HUD, why a gesture didn't count). The floating panel has the same buttons, an **★ armed** slot per effect, a hold-progress ring and status. The panel and HUD are DOM, never part of the video.

## Use it in Google Meet

```bash
npm run build:ext      # -> dist/extension
```

1. Chrome → `chrome://extensions` → turn on **Developer mode** (top right) → **Load unpacked** → pick `dist/extension`.
2. Open a meeting. In **Settings → Video → Camera**, pick **StageFX Camera**. Your self-view now runs through StageFX and the StageFX panel appears in the bottom right.
3. Step out of frame for ~4 s once, so the room is learned. Then gesture, click the panel, or use **Alt+Shift+1–5** (effects), **Alt+Shift+0** (panic), **Alt+Shift+S** (sound), **Alt+Shift+B** (re-learn room). On a Mac, Alt is the **⌥ Option** key.
4. Shortcuts that work from any tab or app: **Alt+Shift+V** vanish / come back with the armed effect, **Alt+Shift+P** panic. Change them, add one per effect, or set them to *Global* (works even when Chrome isn't focused) at `chrome://extensions/shortcuts` (there's a button for it in the extension's popup).
5. Going from the pre-join preview into the call keeps the effect running: no reload, the room stays learned.
4. Switch back to your normal camera any time; StageFX stops and the camera light behaves normally.

The toolbar icon (puzzle piece → StageFX) holds the settings: which effect palms-together plays, sound mode, gestures on/off, "use StageFX for every camera", and the master switch. After rebuilding, press the reload icon on the extension card and reload the Meet tab.

How it works: a script in Meet's page adds a "StageFX Camera" entry to `enumerateDevices()` and answers `getUserMedia({ deviceId: "stagefx" })` with the processed track (the real camera underneath). Everything else is passed through untouched, and any failure falls back to the plain camera. Meet enforces Trusted Types; the extension creates one named policy that only accepts its own files, and the panel never uses HTML strings.

## Sound effects

Each effect has a synthesised sound (WebAudio, no audio files): crows = thump, whoosh, wing flaps and caws; storm = three cracks and rolling thunder; glitch = bit-crushed blips and an "upload" arpeggio. Panel button / `S` cycles:
- **Sound on / only me**: you hear it on your speakers.
- **Call hears it** (Meet only, the default there): the sound is mixed into the microphone track Meet sends, so everyone hears it. Muting in Meet mutes it too. Meet's noise cancellation may soften it; if so, set Settings → Audio → Noise cancellation to off.

`npx vitest run --config vitest.e2e.config.ts test/e2e/sound.e2e.ts` renders every sound to `test/output/sfx_<effect>_<vanish|appear>.wav`.

## Effects

| | Vanish | Appear |
|---|---|---|
| 🐦‍⬛ **crows** (the reference meme) | red flash, colour drains, body turns to a black silhouette, breaks up along an organic noise front; every patch becomes crows and feathers flying out, some at the lens | birds fly in from the edges along curves to points on your body, silhouette fills in dark, colour returns |
| ⚡ **storm** | the room goes dark, electricity crawls over you (and shoots from your fingertips), four flickering strikes, then three bolts converge on your head: white-out, sparks, gone | your outline crackles, the mega-strike brings you back |
| 🔥 **ash** | a fiery front burns across you, the edges glow orange, you crumble into embers and ash that drift up | you re-form out of the fire, embers rising off you |
| 🛸 **teleport** | a column of light, a scanner ring sweeps down; above it you are gone, below it you flicker like a hologram | the ring sweeps down and prints you back in |
| 👾 **glitch** | RGB split, tearing, scanlines, pixelation, then the body uploads as cyan voxels rising off screen | voxels rain back in and the picture re-assembles |

A new effect is one file in `packages/engine/src/effects/` plus one import line in `effects/index.ts`. It shows up in the panel and the hotkeys automatically.

## How it works

```
camera track ─► MediaStreamTrackProcessor ─► VideoFrame
   vision (640px copy):  person mask (selfie segmentation) + hand landmarks (every 2nd frame)
   GPU:                  mask clean-up (remap, blur, EMA) ─► background plate learning ─► compositor
   engine:               gesture → trigger → state machine → effect uniforms + Canvas2D particles
VideoFrame ─► MediaStreamTrackGenerator ─► output track (what the meeting app receives)
```

- **Background plate:** the empty room is learned continuously on the GPU wherever you are not. Pixels it has never seen are filled from blurred surroundings, so vanishing works even if you never step out.
- **Gestures:** hand landmarks are classified by rules, then gated by a zone (below the nose line, not on the face; the face box comes from the person mask). A trigger fires after a 0.6 s hold, needs a release before firing again, and has a 1.2 s cooldown. Palms pressed together usually come back from the hand model as one hand with flickering finger states, so "palms together" means an upright hand at chest centre. This rule was tuned on the reference clip.
- **Safety:** each frame is wrapped in try/catch. A failed frame shows the plain camera, and 3 failures in a row switch to passthrough. Stopping the output track also stops the real camera.

Layout: `packages/engine` (TS core), `packages/panel` (DOM panel and hotkeys), `apps/demo` (demo page and test harness), `public/vendor` (MediaPipe runtime and models, bundled, no network), `test/unit`, `test/e2e`, `test/fixtures`, `test/clips`, `scripts/`.

## Tests

```bash
npm test               # unit (Vitest): classifier, trigger timing, state machine, noise, particles, mask helpers
npm run fakecam        # once: builds test/.cache/fakecam*.y4m from test/clips/reference_meme.mp4 (not included, see below)
npm run test:e2e       # Chrome + fake webcam (Puppeteer, uses your installed Chrome)
npm run contact-sheet  # test/output/contact-sheet.jpg from the e2e frames
RECORD_VIDEO=1 npx vitest run --config vitest.e2e.config.ts test/e2e/record.e2e.ts   # test/output/stagefx-phase1.mp4
```

Unit tests run out of the box (the landmark and mask fixtures they replay are in `test/fixtures`). The end-to-end tests need a fake webcam clip that is not in this repo, because it comes from someone else's video: put a clip of a person in front of a webcam at `test/clips/reference_meme.mp4` and adjust the crop and timings at the top of `scripts/make-fakecam.sh` (empty room first, then the person, palms together twice).

Our fake webcam was the reference meme, cropped to the monitor's webcam view and re-sequenced: empty room for 4.5 s, then the person, with "palms together" at 10.1 s and 19.1 s. The e2e suite checks:
- **Every effect:** a mid-vanish frame differs strongly from the input; the hidden frame matches the empty room inside the person region; the frame after appear matches the input; no console errors.
- **Gestures:** on the real footage, exactly one vanish and one appear, inside the two gesture windows, with no false triggers.
- **Controls:** hotkeys work and are ignored while typing; panic works; a throwing effect falls back to the plain camera; stopping the output turns the camera off.
- **Performance:** fps at 1280×720.
- **Meet extension:** the built extension on a local page that sends Meet's exact CSP + Trusted Types headers: the device is listed, the processed track works, hotkeys, sound reaches the outgoing mic (and doesn't with "only me"), panic, re-requests don't leak, stop turns the camera off, zero policy violations.
- **Sound:** every effect sound is audible, balanced, doesn't clip and ends.
- **Background:** a camera that starts with black frames and a person who never leaves: no black or person-coloured patch while hidden.

`RECORD_FIXTURES=1 npm run test:e2e` re-records the landmark and mask fixtures that the unit tests replay. Headless CI without a GPU: `STAGEFX_GL=swiftshader` (very slow, report-only).

### Measured (Apple M3, Chrome 159, headless Metal)

| 1280×720 @ 30 fps camera | fps | segmentation | hands (every 2nd frame) | compositor (CPU side) | frame out |
|---|---|---|---|---|---|
| idle | 31.0 | 1.1 ms | 21 ms | 0.2 ms | 3.9 ms |
| crows running | ≥ 28.6 | 1.0 ms | 27 ms | 0.3 ms | 3.4 ms |

## Known limitations

- Vision uses the legacy MediaPipe packages shipped with the prototype; only the *lite* hand model is bundled. Hands are the biggest cost per frame (~21–27 ms every other frame) and the main thing to optimise. Migrating to `@mediapipe/tasks-vision` (GPU delegate) is isolated to `vision.ts`.
- Keys only reach the page that has focus (a browser rule). Gestures keep working when you click elsewhere. In Meet the Alt+Shift keys work while the Meet tab is focused; the shortcuts from `chrome://extensions/shortcuts` work from any tab (or any app, if set to Global).
- Without stepping out once, StageFX has never seen the wall behind you; it fills that area smoothly from the surroundings, which looks like a soft blur rather than an empty room.
- No face landmarks yet, so the crows effect has no red eye glow (it is `eye_glow`, phase 3). The face box for the gesture zone is estimated from the person mask.
- If the camera's exposure changes after the room was learned, a faint person-shaped patch can show while you are hidden. The test clip has this baked in (its empty-room and person sections come from different moments of the meme). Exposure/white balance are locked after learning where the camera supports it; `B` re-learns.
- One-hand signs in front of the chest read as "palms together" (by design, see above).
- Gesture fixtures come from one person and one clip. Record a few clips of yourself into `test/clips/` to widen them.

## Next phases (spec section 13)

3. More effects (ash, cloak, portal, shrink, summon, aura, eye glow), Zoom/Teams web
4. Desktop app with an OS virtual camera for native Zoom/Teams
5. Creator kit: plugin docs, `npm run new-effect`, your own sprites/PNGs
