# Manhattan Megacoaster

A roller coaster that only a game could build, through the real streets of Manhattan. Based on [Slop New York](https://github.com/mrdoob/slop-newyork).

[Ride on GitHub Pages](https://garashia.github.io/manhattan-megacoaster/) · [Original city explorer](https://garashia.github.io/manhattan-megacoaster/city.html)

## The ride

23 km in a little under five minutes, in three pieces joined by portals:

1. **Sunset.** Rocket launch up 5th Avenue, straight up the Empire State Building, a 400 m drop onto 34th Street, twin loops on 7th Avenue, off the end of the track over Times Square, through three walls of crystal, across Central Park and head first into a whirlpool in the Lake.
2. **Wormhole.**
3. **Midnight.** Out of a hole in the sky on wings, under the aurora and beside a whale of light, down a neon 7th Avenue, up a UFO's tractor beam, crosstown on 42nd Street along rails that assemble as you arrive, a 200 m loop over the East River, a jump over the whole of Manhattan (1,400 m), and home up the Hudson, which parts for the train. The flying fish and the horse mackerel are there for no good reason.

### Controls

| | |
|---|---|
| Hold / <kbd>Space</kbd> | Boost, on rails |
| Tap / <kbd>Space</kbd> | A trick, in the air |
| <kbd>P</kbd> · <kbd>M</kbd> · <kbd>V</kbd> | Pause · sound · camera (automatic / front seat / chase) |

While riding there is only the speed on screen. Move the pointer or touch the screen for pause, sound and settings (`⋯`): camera, comfort, quality and position.

### Comfort

The course is the path of the rider's head, not of the wheels; curvature and banking are smoothed, and `tests/ride-route.test.mjs` limits how fast any element may turn you. The camera takes out part of the bank, looks into the bend and widens little with speed, the nose of the car stays sharp and steady in front of you, and the edges of the picture darken as rotation rises. The comfort setting does more of this (*強め*) or none (*なし*).

### Requirements

WebGPU. *軽量* (lite, the default on touch devices) and *標準* (standard) draw without shadow maps at a reduced resolution; *高* (high) adds shadows at full resolution. All three lower their resolution further when frames take too long. The whole city is loaded at startup.

To run locally, serve the repository root over HTTP (e.g. `python -m http.server 8000`). `?debug` exposes the ride as `__ride` in the console (`__ride.seek(metres)`).

### For whoever edits the course

Track must not run through track. Every stretch has a `clear`: the metres it needs between its ride line and any other (6 unless `course.js` says otherwise, `set({ clear: 9 })` like any other state). The tests fail where two stretches come closer, and name both. Columns look for a free place to stand by themselves. The three legs are three different times, so they may share a street: only the track of the current one exists.

`?dev` opens the builders' panel, which the ride itself never shows or links to: the room around the rails in green, amber or red, a list of conflicts to jump to, a free camera, and the course's dials (`TUNING` in `course.js`) with a preview. Found a better value? Write it into `TUNING`; `?dev&tune=loopGap:80` tries it without.

### Code

`js/coaster.js` builds the city and runs the ride. The rest is in `js/ride/`:

| | |
|---|---|
| `course.js` | The course: every element, camera shot, effect and title, in street coordinates. **Start here to change the ride.** |
| `route.js` | Track-building maths: loops, corkscrews, arcs, smoothing, speed. No rendering, so it runs in tests |
| `clearance.js` `dev.js` | Track kept clear of track: the check, and the builders' panel (`?dev`) |
| `show.js` | What happens where |
| `shading.js` | Shared noise, palettes and instancing for the shaders, which are written in TSL (compiled to WGSL) |
| `track.js` `gates.js` `portals.js` `sky.js` `ufo.js` `tide.js` `spray.js` `train.js` | Things you see |
| `post.js` | The lens: speed blur, hologram waves, speed lines, ripples, water drops |
| `camera-rig.js` `hud.js` `audio.js` | Camera and comfort, the little interface there is, and sound (all synthesised) |

An imaginary ride: not an existing or physically engineered coaster.

---

# Slop New York

A New York City simulation built with [three.js](https://threejs.org/), WebGPURenderer, and TSL. Explore Manhattan on foot, by car, by bicycle, or by helicopter.

[Try it live](https://mrdoob.github.io/slop-newyork/)

## Make it your own

Fork it, remix it, improve it, break it. Make games, animations, films, experiments, or something completely different. Use it as a starting point and take it wherever you want. Have fun!

Bringing it to your own city? [PORTING.md](PORTING.md) maps out what's reusable, what reads replaceable data, and what's New York through and through.

Explore other cities and community remixes in [Slop Cities](https://github.com/zz85/slop-cities).

## License and data

The project code is available under the [MIT License](LICENSE).

Geographic data: NYC Open Data (including [building footprints and heights](https://data.cityofnewyork.us/City-Government/BUILDING/5zhs-2jue) and [tree locations](https://data.cityofnewyork.us/Environment/Forestry-Tree-Points/hn5i-inap)), [MTA subway entrances](https://data.ny.gov/Transportation/MTA-Subway-Entrances-and-Exits-2024/i9wp-a4ja), and © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). Third-party data and dependencies retain their respective licenses.
