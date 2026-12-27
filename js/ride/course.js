import { Leg, Route, KIND, CLEAR } from './route.js';

// The course: three pieces of track joined by portals, authored in real metres on the real street grid (x = east,
// z = downtown, origin 5th Ave & 42nd St). tests/ride-route.test.mjs rides it against the surveyed buildings.
//
// Marks (see show.js, camera-rig.js and hud.js for what they do):
//   title  - the element's name on screen              gate    - an energy ring around the track
//   crystal - a wall the train smashes through         pulse   - a hologram shockwave running over the city
//   air    - no rails for `len` m, with hoops of fire   beam    - carried by the UFO for `len` m
//   shot   - camera for the automatic view, `len` m    slow    - bullet time for `len` m at speed `k`
//   splash - spray from the water for `len` m          drops   - water on the lens
//   tide   - the river stands up on both sides for `len` m (tide.js)
//   boom   - a hit: flash, shake and sound             preset  - time of day (hidden by a portal)
//
// Track must not run through track: tests/ride-route.test.mjs fails where two stretches of one leg come closer than
// their `clear` (metres; set({ clear: 9 }) like any other state). See clearance.js, and ?dev to look at it.

// What the course's builders may turn: [value, least, most, step, what it does]. Riders never see these; `?dev` shows them
// as sliders with the conflicts they cause (dev.js). Try a value there, then write it here.
const TUNING = {
  clear: [CLEAR, 4, 14, 0.5, 'レール同士に必要なすき間 (m)'],
  loopGap: [92, 0, 120, 2, '2連ループの前後の間隔 (m)'],
  loopShift: [7, 4, 11, 0.5, 'ループの入口と出口の横ずれ (m)'],
  diveOffset: [22, 0, 40, 1, '湖面のレールと渦ダイブの横の間隔 (m)'],
  megaLoopShift: [22, 6, 40, 1, '200mループの横ずれ (m)']
};
const defaults = Object.fromEntries(Object.entries(TUNING).map(([k, [v]]) => [k, v]));

const THEME = { ember: 0, sun: 1, crystal: 2, lake: 3, void: 4, aurora: 5, ufo: 6, neon: 7, river: 8, space: 9, finale: 10 };

const LAKE = { x: -656, y: 1.24, z: -2583, radius: 46 };
const UFO = { x: -584, y: 476, z: -285, radius: 62 };
const SKY_PORTAL = { x: -584, y: 762, z: -3150 };
const FIREWORKS = { x: -1700, z: 60 };

function sunset(tune) {
  const leg = new Leg('sunset', 0, 15, 2064, 0, { v: 4, clear: tune.clear });
  leg.set({ v: 6, accel: 0.8, theme: THEME.ember });
  leg.mark('music', { part: 'station' }).mark('title', { name: 'MANHATTAN MEGACOASTER', sub: '5th Avenue Station', hold: 3.4 });
  leg.to(0, 15, 2030);

  // 0 -> 300 km/h up 5th Avenue, past the Flatiron
  leg.mark('launch').mark('music', { part: 'drive' }).mark('title', { name: 'ROCKET LAUNCH', sub: '5th Ave · 0-300 km/h' });
  leg.set({ v: 92, accel: 0.42 });
  for (const z of [1990, 1930, 1860, 1780, 1690, 1590, 1480, 1360]) leg.to(0, 15.5, z).mark('gate', { style: 'boost' });
  leg.to(0, 20, 1240).to(0, 46, 1130).to(0, 62, 1050).to(0, 48, 970).to(2, 25, 880).to(4, 23, 812);

  // Straight up the Empire State Building, then around its crown
  leg.mark('title', { name: 'EMPIRE CLIMB', sub: '垂直上昇 → 頂上スパイラル' });
  leg.set({ v: 60, accel: 0.25 }).pitch(92, 0, 90).vertical(140).mark('gate', { style: 'boost' });
  leg.set({ v: 44 }).pitch(60, 90, 14);
  leg.arc(-80, 686, 85, -10, -450, 408, { r1: 46, state: { v: 40, theme: THEME.sun } });

  // Hang over the edge above 34th Street... and drop
  leg.set({ v: 13, accel: 0.9 }).run(34, 1).mark('music', { part: 'hang' }).mark('title', { name: 'SKYFALL 400m', sub: '34th Street · 真下です', hold: 3 });
  leg.mark('shot', { view: 'edge', len: 26 }, -30);
  leg.set({ v: 80, accel: 0.12 }).pitch(38, 0, -90).vertical(150).mark('gate', { style: 'fire' });
  leg.pitch(125, -90, 0).mark('music', { part: 'drive' }).mark('pulse', { color: 0 }).mark('boom', { power: 0.6 });
  leg.set({ v: 66, accel: 0.2 }).to(-330, 29, 640).to(-400, 76, 640).to(-460, 116, 640);
  leg.arc(-460, 516, 124, 90, 180, 116).to(-585, 84, 440).to(-584, 40, 370).to(-582, 23, 318);

  // Two big loops between the walls of 7th Avenue
  leg.heading = 0;
  leg.mark('title', { name: 'TWIN GIANT LOOPS', sub: '7th Avenue' });
  leg.set({ v: 54, accel: 0.12 }).loop(47, -tune.loopShift).run(tune.loopGap).mark('shot', { view: 'chase', len: 300 }).loop(44, tune.loopShift);

  // Off the end of the track: over Times Square with nothing underneath
  leg.to(-583, 21, 120).mark('title', { name: 'TIMES SQUARE JUMP', sub: 'レール、ここで終わりです', hold: 3 });
  leg.set({ v: 72, accel: 0.5 }).to(-584, 22, 60).to(-584, 34, 8).to(-584, 58, -34);
  leg.mark('boom', { power: 0.5, jump: true }).mark('air', { len: 385, hoops: 4, style: 'fire', scale: 1.35 }).mark('gate', { style: 'fire' });
  leg.mark('shot', { view: 'orbit', len: 330, from: -0.5, sweep: 2.7, far: 20 }, 25).mark('slow', { len: 190, k: 0.42 }, 105);
  leg.set({ kind: KIND.air, accel: 0.1, v: 60 });
  const arc = [];
  for (let i = 1; i <= 8; i++) { const d = i / 8; arc.push([-584, 58 + 4 * 62 * d * (1 - d), -34 - 376 * d]); }
  leg.rollThrough(arc, 1);
  leg.set({ kind: KIND.rail, v: 78, accel: 0.4, inv: 0 });
  leg.mark('boom', { power: 1 }).mark('pulse', { color: 1 });
  leg.to(-584, 34, -450).to(-584, 21, -500).to(-584, 17, -560);

  // Three walls of crystal across 7th Avenue
  leg.mark('title', { name: 'CRYSTAL BREAKER', sub: '激突注意。避けません' });
  leg.set({ v: 86, theme: THEME.crystal });
  leg.to(-584, 16, -650).mark('crystal').to(-584, 16, -750).mark('crystal').to(-584, 16, -850).mark('crystal').to(-584, 18, -940);

  // Over the rooftops of 57th Street and into the park
  leg.set({ v: 66, accel: 0.2, theme: THEME.lake }).to(-584, 40, -1060).to(-584, 70, -1160).to(-584, 82, -1250).to(-584, 72, -1340).to(-588, 46, -1440);
  leg.mark('title', { name: 'TREETOP RUSH', sub: 'Central Park' });
  leg.to(-612, 30, -1540).to(-650, 27, -1660).to(-648, 27, -1790).to(-606, 27, -1920).to(-566, 27, -2050).to(-562, 27, -2170);
  leg.to(-578, 22, -2280).to(-600, 9, -2370).to(-620, 4.2, -2440).mark('splash', { len: 190 }).mark('drops', {}, 60);
  leg.mark('title', { name: 'LAKE SKIMMER', sub: 'The Lake' }).mark('shot', { view: 'skim', len: 100 }, 62);
  leg.set({ v: 72, accel: 0.4 }).to(LAKE.x + tune.diveOffset - 1, 4, -2520).to(LAKE.x + tune.diveOffset, 4, -2585).to(LAKE.x + tune.diveOffset, 4, -2640);

  // Up, over backwards, and straight down into the whirlpool
  leg.heading = 0;
  leg.mark('title', { name: 'VORTEX DIVE', sub: '湖の底は、別の時間', hold: 3 });
  leg.set({ v: 58, accel: 0.3 }).pitch(57, 0, 90).vertical(108);
  leg.state.inv = 1;
  leg.pitch(57, 90, 270, { shift: -tune.diveOffset }); // down beside the rails it came on, into the middle of the lake
  leg.set({ v: 75, theme: THEME.void }).vertical(-16);
  leg.mark('portal', { from: 'lake' });
  return leg;
}

function wormhole(tune) {
  const leg = new Leg('wormhole', -640, 4000, -4500, 180, { v: 80, bank: 0.12, clear: tune.clear });
  leg.set({ kind: KIND.warp, theme: THEME.void, v: 150, accel: 0.8 });
  leg.mark('music', { part: 'warp' }).mark('title', { name: 'TIME WARP', sub: '18:50 → 23:59' }).mark('preset', { id: 'midnight' }, 40);
  const path = [[-640, 4000, -4400], [-620, 4012, -4240], [-560, 4030, -4080], [-520, 4010, -3920], [-548, 3970, -3750],
    [-610, 3950, -3590], [-640, 3975, -3430], [-610, 4020, -3270], [-570, 4040, -3110], [-560, 4030, -2950], [-575, 4005, -2800], [-584, 4000, -2650]];
  path.forEach((p, i) => { leg.to(...p); if (i % 2) leg.mark('gate', { style: 'warp' }); });
  leg.to(-584, 4000, -2560);
  leg.mark('portal', { from: 'warp' });
  return leg;
}

function midnight(tune) {
  const { x, y, z } = SKY_PORTAL;
  const leg = new Leg('midnight', x, y, z, 180, { v: 95, clear: tune.clear });

  // Out of the sky above the same park, five hours later
  leg.set({ kind: KIND.air, theme: THEME.aurora, v: 70, accel: 0.5 });
  leg.mark('air', { len: 1500 }).mark('music', { part: 'glide' }).mark('title', { name: 'AURORA GLIDE', sub: '高度 760m · 翼、展開', hold: 3.4 }, 30);
  leg.mark('shot', { view: 'heli', len: 330 }, 60);
  leg.to(-584, 760, -3060).to(-584, 736, -2940).to(-584, 690, -2790).to(-584, 628, -2620);
  leg.set({ v: 84 }).rollThrough([[-584, 570, -2480], [-584, 508, -2340], [-584, 440, -2190]], -1);
  leg.set({ inv: 0 }).mark('gate', { style: 'warp' }).to(-584, 372, -2040).mark('gate', { style: 'warp' }).to(-584, 304, -1890).mark('gate', { style: 'warp' }).to(-584, 246, -1750);

  // Back on rails, down into the neon canyon
  leg.mark('boom', { power: 0.7 }).mark('pulse', { color: 2 }).mark('music', { part: 'neon' });
  leg.set({ kind: KIND.rail, theme: THEME.neon, v: 82, accel: 0.25 }).to(-585, 204, -1640).to(-585, 150, -1500).to(-585, 98, -1350);
  leg.mark('title', { name: 'NEON CANYON', sub: '7th Avenue, 0:00' });
  leg.to(-585, 58, -1200).to(-585, 36, -1050).to(-585, 27, -900).to(-584, 25, -760).to(-584, 25, -620);

  // Times Square: taken
  leg.set({ v: 34, accel: 0.55, theme: THEME.ufo }).mark('title', { name: 'ABDUCTION', sub: '……え、線路は?', hold: 3 }, 120);
  leg.to(-584, 26, -500).to(-584, 28, -420).to(-584, 30, -345);
  leg.mark('beam', { len: 470 }).mark('music', { part: 'hang' }).mark('shot', { view: 'static', at: [-572, 6, -214], fov: 66, len: 150 }, 14);
  leg.set({ kind: KIND.beam, bank: 0 });
  leg.push(-584, 33, -318, 180, { level: 0.6 });
  const spin = [[36, -302, 0], [48, -289, 0.01]];
  for (let i = 1; i <= 24; i++) spin.push([48 + (438 - 48) * (i / 24), UFO.z, i / 24]);
  for (const [h, zz, t] of spin) leg.push(-584, h, zz, 180 + 360 * (t * t * (3 - 2 * t)), { level: 1, v: 48 });
  leg.heading = 180;
  leg.push(-584, 456, -276, 540, { level: 1, v: 48 });
  leg.push(-584, 466, -258, 540, { level: 0.7, v: 60 });
  leg.set({ kind: KIND.rail, theme: THEME.neon, bank: 1, v: 78, accel: 0.8 });
  leg.push(-584, 468, -232).mark('boom', { power: 0.9 });

  // Spat out over 42nd Street: down past Bryant Park, crosstown at full speed on track that builds itself
  leg.to(-584, 466, -180).mark('music', { part: 'neon' }).mark('title', { name: 'UFO SLINGSHOT', sub: '42nd Street へ射出' });
  leg.arc(-404, -180, 180, 180, 90, 340, { ease: true, state: { v: 60, accel: 0.4 } });
  leg.heading = 90;
  leg.set({ v: 96, accel: 0.12 }).pitch(70, 0, -62);
  { const p = leg.last; leg.push(p.x + 88, p.y - 166, 0.5, 90, { bank: 0 }); }
  leg.pitch(165, -62, 0).mark('pulse', { color: 3 }).mark('boom', { power: 0.6 });
  leg.set({ v: 104, accel: 0.4, build: 1 }).mark('title', { name: 'BUILD-A-RAIL RUN', sub: '線路は、いま作ってます' });
  leg.to(0, 26, 0.5).mark('gate', { style: 'neon' }).to(130, 26, 0.5).to(250, 27, 0.5).mark('gate', { style: 'neon' }).to(370, 27, 0.5);
  leg.rollThrough([[490, 27, 0.5], [610, 27, 0.5], [730, 27, 0.5], [850, 27, 0.5]], 1);
  leg.set({ inv: 0 }).to(890, 28, 0.5).mark('gate', { style: 'neon' }).to(950, 30, 0.5).to(1070, 31, 0.5).mark('gate', { style: 'neon' });

  // The East River: room for a loop as tall as a tower
  leg.set({ v: 92, accel: 0.5, theme: THEME.river }).to(1180, 27, 0.5).to(1280, 13, 0.5).to(1370, 5, 0.5).mark('splash', { len: 110 }).mark('drops', {}, 30);
  leg.to(1430, 5, 0.5).to(1470, 6, 0.5);
  leg.heading = 90;
  leg.mark('title', { name: 'MEGA LOOP 200m', sub: 'East River', hold: 3.2 }).mark('shot', { view: 'static', at: [1440, 34, 185], look: [1490, 100, -9], fov: 64, len: 330 }, 215);
  leg.set({ build: 0 }).loop(95, -tune.megaLoopShift).run(80, 8);
  leg.set({ v: 58, accel: 0.4 });
  { const p = leg.last; leg.arc(p.x, p.z + 150, 150, -90, 0, 34); }
  leg.mark('title', { name: 'DOUBLE CORKSCREW', sub: 'Q方面、ねじれています' }).run(10).corkscrew(8, 340, 2, 1).run(10);
  { const p = leg.last; const r = 680 - p.z; leg.set({ v: 64 }).arc(p.x - r, p.z, r, 0, 90, 9); }

  // Midtown is in the way, so over it
  leg.heading = 270;
  leg.set({ v: 150, accel: 0.55, theme: THEME.space }).mark('launch').mark('title', { name: 'SPACE JUMP', sub: 'マンハッタンを、飛び越えます', hold: 3.6 });
  leg.to(1520, 8, 680).mark('gate', { style: 'boost' });
  leg.pitch(165, 0, 55).mark('boom', { power: 1, jump: true }).mark('pulse', { color: 4 });
  const p0 = leg.last, span = 3700, slope = Math.tan(55 * Math.PI / 180);
  leg.mark('air', { len: 5000 }).mark('music', { part: 'space' }).mark('shot', { view: 'chase', len: 900 }, 40).mark('shot', { view: 'orbit', len: 1150, from: 2.2, sweep: -2.6, far: 24, high: 7 }, 2000).mark('slow', { len: 900, k: 0.55 }, 2100);
  leg.set({ kind: KIND.air, v: 250, accel: 0.5 });
  for (let i = 1; i <= 40; i++) {
    const d = (i / 40) * span;
    if (i === 24) leg.set({ v: 210, accel: 0.4 });
    if (i === 34) leg.set({ v: 120, accel: 0.8 });
    leg.push(p0.x - d, p0.y + slope * d * (1 - d / span), 680);
    if (i === 20) leg.mark('title', { name: '高度 1,400m', sub: 'NEW YORK CITY', hold: 3.4 }).mark('pulse', { color: 5, ground: 1, reach: 9000, speed: 1500, strength: 1.2 });
    if (i >= 29 && i < 40 && i % 2) leg.mark('gate', { style: 'fire' });
  }
  leg.heading = 270;
  leg.set({ v: 82, theme: THEME.finale }).pitch(150, -55, 0);

  // Down on the Hudson, round to face the skyline, and home under the fireworks
  leg.set({ kind: KIND.rail, v: 74, accel: 0.4 }).mark('boom', { power: 1 }).mark('pulse', { color: 5 }).mark('splash', { len: 130, big: 1 }).mark('drops');
  leg.mark('tide', { len: 740 }, 70).mark('title', { name: 'MOSES MODE', sub: 'ハドソン川、割れます', hold: 3 }, 190).mark('shot', { view: 'heli', len: 150, side: 1, off: 40, high: 46, back: 62 }, 330)
    .mark('title', { name: 'TOBIUO ARCH', sub: 'トビウオとアジの群れ(※川です)', hold: 3 }, 500);
  leg.mark('title', { name: 'SPLASHDOWN', sub: 'Hudson River', hold: 2 }).mark('fireworks').mark('music', { part: 'finale' });
  { const p = leg.last; leg.to(p.x - 60, 5, 680); const q = leg.last; leg.arc(q.x, 370, 310, 90, 270, 9, { state: { v: 60, accel: 0.4 } }); }
  leg.mark('title', { name: 'GRAND FINALE', sub: 'おかえりなさい', hold: 5 }).mark('shot', { view: 'heli', len: 150 }, -260);
  leg.heading = 90;
  leg.set({ v: 34, accel: 0.6 }).run(120, 1).set({ v: 8, accel: 1 }).run(70, 0).run(14, 0);
  leg.mark('finish');
  return leg;
}

/** `tune`: values to try in place of TUNING's */
function buildCourse({ tune = {}, ...options } = {}) {
  const t = { ...defaults, ...tune };
  return new Route([sunset(t), wormhole(t), midnight(t)], options);
}

export { buildCourse, TUNING, THEME, LAKE, UFO, SKY_PORTAL, FIREWORKS };
