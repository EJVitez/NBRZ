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

**Safety:** clear an arm's length on every side. The horizon never tilts in VR and hard turns narrow your
view, but fast flight can still make people queasy, so start seated and take breaks. A fan
blowing at your face helps a lot, with both nausea and realism.

## How it works

Static ES modules, no build step; uses the three.js already in `/studio/vendor`.

```
js/flight.js   aerodynamics (lift, drag, bank, parachute) and the autopilot
js/world.js    the mountain: height grid, trees, gates, collisions
js/scenery.js  terrain, sky, forest and water shaders, light gates, wind streaks
js/body.js     arms / thumbsticks → flight input, haptics
js/suit.js     your arms, wings and parachute
js/audio.js    synthesised wind (per ear), fabric flap, chimes
js/hud.js      wrist altimeter, floating panel, comfort edges
js/main.js     game flow, menu, camera
```

Good dials to turn: `K`, `MAX_BANK` and `TURN_ASSIST` in `flight.js`; `PROFILE`, `halfWidth` and
`SPIRES` in `world.js`; `SKIES` in `scenery.js`.

Run it: `python3 -m http.server` in the repo root, then open `http://localhost:8000/wingsuit/`.
A headset needs HTTPS, so use a deployed preview there.
Test it: `node --test wingsuit/test.mjs` (real glide numbers, and that the whole course is flyable).
