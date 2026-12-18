# StageFX

Real-time, gesture-triggered camera effects for video calls. Put your palms together at your chest and dissolve into a flock of crows; do it again and they fly back and re-form you. Everything runs locally in the browser: no frame, mask or landmark ever leaves the machine.

Built from `StageFX_Build_Spec.md` (in `~/Downloads`), porting the `stagefx-live` prototype to strict TypeScript.

**Status: phase 1 of 5 (engine + demo) is done.** The Meet extension is phase 2.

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

Keys on the demo page: `1` crows · `2` storm · `3` glitch (same key again brings you back) · `0` panic (plain camera, again = effects back on) · `B` re-learn background · `M` mirror the preview. The floating panel has the same buttons, an **★ armed** slot per effect, a hold-progress ring and status. The panel and HUD are DOM, never part of the video.

## Effects

| | Vanish | Appear |
|---|---|---|
| 🐦‍⬛ **crows** (the reference meme) | red flash, colour drains, body turns to a black silhouette, breaks up along an organic noise front; every patch becomes crows and feathers flying out, some at the lens | birds fly in from the edges along curves to points on your body, silhouette fills in dark, colour returns |
| ⚡ **storm** | room goes dark blue, electric outline, three lightning strikes, white flash, gone in falling sparks | the same in reverse |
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
npm run fakecam        # once: builds test/.cache/fakecam*.y4m from test/clips/reference_meme.mp4
npm run test:e2e       # Chrome + fake webcam (Puppeteer, uses your installed Chrome)
npm run contact-sheet  # test/output/contact-sheet.jpg from the e2e frames
RECORD_VIDEO=1 npx vitest run --config vitest.e2e.config.ts test/e2e/record.e2e.ts   # test/output/stagefx-phase1.mp4
```

The fake webcam is the reference meme, cropped to the monitor's webcam view and re-sequenced: empty room for 4.5 s, then the person, with "palms together" at 10.1 s and 19.1 s. The e2e suite checks:
- **Every effect:** a mid-vanish frame differs strongly from the input; the hidden frame matches the empty room inside the person region; the frame after appear matches the input; no console errors.
- **Gestures:** on the real footage, exactly one vanish and one appear, inside the two gesture windows, with no false triggers.
- **Controls:** hotkeys work and are ignored while typing; panic works; a throwing effect falls back to the plain camera; stopping the output turns the camera off.
- **Performance:** fps at 1280×720.

`RECORD_FIXTURES=1 npm run test:e2e` re-records the landmark and mask fixtures that the unit tests replay. Headless CI without a GPU: `STAGEFX_GL=swiftshader` (very slow, report-only).

### Measured (Apple M3, Chrome 159, headless Metal)

| 1280×720 @ 30 fps camera | fps | segmentation | hands (every 2nd frame) | compositor (CPU side) | frame out |
|---|---|---|---|---|---|
| idle | 31.0 | 1.1 ms | 21 ms | 0.2 ms | 3.9 ms |
| crows running | ≥ 28.6 | 1.0 ms | 27 ms | 0.3 ms | 3.4 ms |

## Known limitations (phase 1)

- Vision uses the legacy MediaPipe packages shipped with the prototype; only the *lite* hand model is bundled. Hands are the biggest cost per frame (~21–27 ms every other frame) and the main thing to optimise. Migrating to `@mediapipe/tasks-vision` (GPU delegate) is isolated to `vision.ts`.
- No face landmarks yet, so the crows effect has no red eye glow (it is `eye_glow`, phase 3). The face box for the gesture zone is estimated from the person mask.
- If the camera's exposure changes after the room was learned, a faint person-shaped patch can show while you are hidden. The test clip has this baked in (its empty-room and person sections come from different moments of the meme). Exposure/white balance are locked after learning where the camera supports it; `B` re-learns.
- One-hand signs in front of the chest read as "palms together" (by design, see above).
- Gesture fixtures come from one person and one clip. Record a few clips of yourself into `test/clips/` to widen them.

## Next phases (spec section 13)

2. Meet extension: a selectable "StageFX Camera" device, getUserMedia hook, panel in the page, popup settings, Alt+Shift hotkeys
3. More effects (ash, cloak, portal, shrink, summon, aura, eye glow), sound, Zoom/Teams web
4. Desktop app with an OS virtual camera for native Zoom/Teams
5. Creator kit: plugin docs, `npm run new-effect`, your own sprites/PNGs
