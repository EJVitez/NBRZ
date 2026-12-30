# NBRZ Wingsuit

Jump off a 2,800 m ledge and fly a canyon to the valley floor. Your arms are the wings.
Runs in the Meta Quest Browser (VR) and in any desktop or phone browser. Live at `/wingsuit/`.

## Fly

| | VR (controllers or hands) | Screen |
|---|---|---|
| Jump | hold both arms out wide | Space / Jump button |
| Glide | arms wide | centre the mouse |
| Dive | tuck your arms to your sides | mouse down, W, or Shift to tuck |
| Flare / climb | raise both arms | mouse up, S |
| Turn | lower the arm on that side | mouse left/right, A / D |
| Parachute | squeeze both grips (hands: pinch both) | Space |
| Back to the ledge | B or Y | R |
| Sitting down | pull a trigger on the ledge, then use either thumbstick (forward = dive) | |

Click a thumbstick to switch the comfort edges on or off; A or X on the ledge re-centres you.
Controllers track better than bare hands, because the headset's cameras can lose hands held out wide.

## Score

Flying within 22 m of rock, trees or buildings fills your **flow**, which multiplies everything you earn
(up to ×8). Close calls, gates and landing on the target add bonuses. Climb to safety and flow drains;
crash and it's gone. Medals: 12,000 bronze, 32,000 silver, 60,000 gold. A pilot flies ahead, trailing smoke.

**Safety:** clear an arm's length on every side. The horizon never tilts in VR and hard turns narrow your
view, but fast flight can still make people queasy, so start seated and take breaks. A fan
blowing at your face helps a lot, with both nausea and realism.

## How it works

Static ES modules, no build step; uses the three.js already in `/studio/vendor`.

```
js/flight.js   aerodynamics (lift, drag, bank, parachute) and the autopilot
js/world.js    the mountain: height grid, trees, gates, collisions
js/scenery.js  terrain, sky, forest, grass, height fog, colour grade, light gates, wind streaks
js/landmarks.js village, bridge, train, cable car, balloons, river and falls, birds, clouds
js/pacer.js    the pilot ahead
js/score.js    flow, multiplier, medals (pure logic)
js/feel.js     screen shake, zoom kicks, slow motion, and the frame-rate guard
js/body.js     arms / thumbsticks → flight input, haptics
js/suit.js     your arms, wings and parachute
js/audio.js    synthesised wind (per ear), fabric flap, chimes, canyon echo
js/music.js    four music parts that fade with speed, flow and danger
js/hud.js      wrist altimeter, floating panel, comfort edges
js/main.js     game flow, menu, camera
```

Good dials to turn: `K`, `MAX_BANK` and `TURN_ASSIST` in `flight.js`; `PROFILE`, `halfWidth` and
`SPIRES` in `world.js`; `SKIES` in `scenery.js`.

Rules worth keeping:

- **Never move the camera for effect in VR.** Shake, zoom and slow motion are screen-only; in a headset
  the same moments use sound and haptics.
- **No post-processing passes.** They cost a headset too much, so the colour grade and fog are in the shaders.
- **Keep it cheap:** about 60 draw calls and 530k triangles on the views measured so far
  (drawn once per eye in a headset). If frames
  drop, `Governor` in `feel.js` thins the grass and rocks.
- `?debug` exposes `window.wingsuit`, and `wingsuit.auto = true` lets the autopilot fly.

Where the ideas came from: [Meta, comfort](https://developers.meta.com/vr/design/locomotion-comfort-usability/) and
[performance](https://developers.meta.com/vr/documentation/web/webxr-perf-bp/),
[RUSH, on scale and speed](https://developers.meta.com/vr/blog/developer-perspectives-the-binary-mill/),
[Ghost of Tsushima, wind and particles](https://blog.playstation.com/2021/01/12/how-stunning-visual-effects-bring-ghost-of-tsushima-to-life/),
[Echo Point Nova, movement feel](https://www.gamedeveloper.com/design/deep-dive-the-movement-of-echo-point-nova),
[Decima, height fog](https://www.advances.realtimerendering.com/s2017/DecimaSiggraph2017.pdf),
[layered game music](https://www.gamedeveloper.com/game-platforms/pure-vertical-layering-for-game-music-composers-from-spyder-to-sackboy-gdc-2021-).

Run it: `python3 -m http.server` in the repo root, then open `http://localhost:8000/wingsuit/`.
A headset needs HTTPS, so use a deployed preview there.
Test it: `node --test wingsuit/test.mjs` (real glide numbers, and that the whole course is flyable).
