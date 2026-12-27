# Manhattan Megacoaster

An original elevated, point-to-point roller coaster through real Manhattan street geography, based on [Slop New York](https://github.com/mrdoob/slop-newyork).

[Ride on GitHub Pages](https://garashia.github.io/manhattan-megacoaster/) · [Original city explorer](https://garashia.github.io/manhattan-megacoaster/city.html)

## Ride
- Automatic front-seat or chase view, pause/restart, seek anywhere, 1×–8× time acceleration, four lighting presets.
- A long route from 23rd Street to Central Park and back through Midtown, then eastward serpentine runs; 37.91 km in 3D at the current data snapshot (253 track chunks, maximum track elevation 153 m). The exact length is calculated at startup.
- Real building footprints, facade materials, moving cars and pedestrians are inherited from the upstream city code. This is an imaginary ride, not an existing or physically engineered coaster.
- Requires WebGPU and a reasonably capable GPU. Lite starts at 0.7 render pixel ratio with a 1.55 km far plane, no SSR/GTAO or dynamic shadow maps, nearby traffic updates at 30 Hz, and per-track-chunk distance/frustum rejection. High extends the draw distance and shows highway traffic. City geometry is still loaded at startup; this is not full geographic tile streaming.
- To run locally, serve the repository root over HTTP with a local static server (e.g. `python -m http.server 8000`).

The original city explorer remains in `city.html`. Coaster logic is in `js/coaster.js`.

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
