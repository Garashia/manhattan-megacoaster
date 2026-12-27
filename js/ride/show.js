import * as THREE from 'three/webgpu';
import { KIND, clamp, lerp, smooth } from './route.js';
import { ride, THEMES } from './shading.js';
import { createTrack } from './track.js';
import { createGates, createCrystals } from './gates.js';
import { createPortals, createWormhole } from './portals.js';
import { createAurora, createFireworks, createHorizon, createWhale } from './sky.js';
import { createUfo } from './ufo.js';
import { createSpray } from './spray.js';
import { createTide } from './tide.js';
import { createTrain } from './train.js';
import { LAKE } from './course.js';

// Everything the ride adds to the city, and what it does when. Lasting states (is the lake open? is it night?) are
// functions of the distance `s`, so the ride can start anywhere; one-off events fire as the train passes their mark.

const window01 = (s, start, length, ease) => clamp((s - start) / ease, 0, 1) * clamp((start + length - s) / ease, 0, 1);

function createShow({ scene, route, lighting, post, audio, rig, quality }) {
  const track = createTrack(scene, route);
  const gates = createGates(scene, route);
  const crystals = createCrystals(scene, route);
  const portals = createPortals(scene);
  const warp = createWormhole(scene, route);
  const horizon = createHorizon(scene);
  const aurora = createAurora(scene, { steps: quality.auroraSteps });
  const fireworks = createFireworks(scene, { sparks: quality.sparks });
  const whale = createWhale(scene);
  const ufo = createUfo(scene);
  const spray = createSpray(scene);
  const tide = createTide(scene, route);
  const train = createTrain(scene);

  const [sunset, wormhole, midnight] = route.legs;
  const marks = route.marks;
  const find = (type, test = () => true) => marks.find((m) => m.type === type && test(m));
  const title = (name) => find('title', (m) => m.name === name).s;
  const vortexAt = title('VORTEX DIVE'), beam = find('beam'), slows = marks.filter((m) => m.type === 'slow'), splashes = marks.filter((m) => m.type === 'splash');
  const show = find('fireworks').s, music = marks.filter((m) => m.type === 'music');
  const presetFor = (s) => (s >= wormhole.start + 40 ? 'midnight' : 'golden');

  let shown = null, clock = 0, wings = 0, thrust = 0, flash = 0, wind = 0, popAt = 0, boost = 0;
  const themeColor = new THREE.Color(), white = new THREE.Color(0xffffff), V = new THREE.Vector3();
  const night = (s) => {
    const id = presetFor(s);
    if (lighting.activePresetId !== id) { lighting.applyPreset(id); post.grade.applyPreset(id); }
  };
  const pulse = (at, theme, options) => post.pulse(at, theme, { ...options, strength: options.strength * (lighting.activePresetId === 'midnight' ? 1 : 0.3) }); // daylight is exposed brighter
  const flashNow = (amount, hex) => { flash = Math.max(flash, amount); post.u.flashColor.value.set(hex); };
  const kindAt = (s) => route.kind[clamp(Math.round(s), 0, route.count - 1)];

  function fire(m, s, speed) {
    route.position(m.s, V, route.legAt(m.s));
    if (m.type === 'launch') { audio.play('launch'); flashNow(0.25, THEMES[route.theme[Math.round(m.s)]][1]); rig.shake = 0.7; thrust = 1.6; }
    if (m.type === 'boom') { audio.play('boom', m.power); rig.shake = Math.max(rig.shake, m.power * 1.6); post.u.ripple.value = m.power; post.u.rippleAge.value = 0; flashNow(0.12 * m.power, 0xfff2dd); }
    if (m.type === 'pulse') pulse({ x: V.x, y: m.ground ? 0 : Math.max(0, V.y - 6), z: V.z }, m.color ?? route.theme[Math.round(m.s)], { strength: m.strength ?? 1, reach: m.reach ?? 1100, speed: m.speed ?? 330 });
    if (m.type === 'gate') audio.play('gate');
    if (m.type === 'crystal') { audio.play('crystal'); rig.shake = Math.max(rig.shake, 1); flashNow(0.14, 0x9befff); post.u.ripple.value = 0.8; post.u.rippleAge.value = 0; pulse(V, 2, { strength: 0.9, reach: 420, speed: 260 }); }
    if (m.type === 'splash') { audio.play('splash', m.big ? 1.2 : 0.8); if (m.big) { spray.crownAt.value.set(V.x, -1.6, V.z); spray.crownAge.value = 0; rig.shake = 1.6; } }
    if (m.type === 'tide') { audio.play('tide'); rig.shake = Math.max(rig.shake, 1.2); }
    if (m.type === 'drops') post.u.drops.value = 1;
    if (m.type === 'portal') { audio.play('portal'); flashNow(1, m.from === 'lake' ? 0xbfa8ff : 0xd8f4ff); }
    if (m.type === 'beam') audio.play('beam');
    if (m.type === 'finish') audio.play('finish');
  }

  // Put every lasting state where it belongs at `s`
  function reset(s) {
    night(s);
    post.clear();
    flash = 0; rig.shake = 0;
    wings = thrust = kindAt(s) === KIND.air ? 1 : 0;
    spray.crownAge.value = 99;
    fireworks.start.value = s > show ? clock - 30 : -1;
    crystals.update(s, 0, 0);
    for (const w of crystals.walls) if (s > w.s) crystals.update(s, 9, 0);
  }

  function update(dt, { s, leg, speed, rate, playing, view, front, comfort, trick, boosting }) {
    clock += dt * rate;
    const slow = slowAt(s);
    const kind = kindAt(s);
    night(s);
    const code = route.theme[clamp(Math.round(s + 40), 0, route.count - 1)];

    // The train's state, shared by all shaders
    ride.s.value = s; ride.clock.value = clock; ride.speed.value = speed; ride.beat.value = audio.beat();
    ride.pos.value.copy(rig.P); ride.fwd.value.copy(rig.F); ride.up.value.copy(rig.U); ride.right.value.copy(rig.R);
    const ease = (a, b, k) => a + (b - a) * (1 - Math.exp(-dt * rate * k));
    const nearAir = kind === KIND.air || kindAt(Math.min(s + 30, leg.end)) === KIND.air;
    wings = ease(wings, nearAir ? 1 : 0, 3.2);
    boost = ease(boost, boosting ? 1 : 0, 6);
    const launching = marks.some((m) => m.type === 'launch' && s > m.s && s < m.s + 260);
    thrust = ease(thrust, Math.max(kind === KIND.air ? 0.8 : 0, launching ? 1.2 : 0, boost), 4);
    ride.thrust.value = thrust;
    train.wings.value = smooth(wings); train.theme.value = code; train.trailAmount.value = ease(train.trailAmount.value, kind === KIND.air ? 1 : 0.35, 3);
    train.flames.visible = thrust > 0.02;
    train.frontRow.visible = !front; train.outside.value = front ? 0 : leg === sunset ? 0.25 : 1;
    train.update(route, s, leg, front ? null : rig.camera, !front && kind !== KIND.beam, trick);
    crystals.update(s, playing ? dt * rate : 0, speed);

    // Which parts of the world exist now
    if (leg !== shown) { shown = leg; track.show(leg); ride.leg.value.set(leg.start, leg.end); }
    const inWarp = leg === wormhole, late = leg === midnight, atNight = late || inWarp;
    warp.group.visible = inWarp || s > sunset.end - 40;
    track.group.visible = gates.group.visible = true;
    crystals.mesh.visible = leg === sunset && s > title('TIMES SQUARE JUMP') - 200 && s < title('TREETOP RUSH');
    const open = leg === sunset ? smooth((s - vortexAt - 60) / 170) : 0;
    portals.lakeOpen.value = open; portals.lake.visible = open > 0.01;
    portals.sky.visible = late && s < midnight.start + 900;
    ufo.group.visible = late && s < beam.s + 2600 && s > midnight.start + 400;
    ufo.beamOn.value = late ? window01(s, beam.s - 420, beam.len + 470, 160) : 0;
    ufo.alarm.value = late ? window01(s, beam.s - 200, beam.len + 300, 100) : 0;
    if (ufo.group.visible) ufo.update(clock);
    tide.group.visible = late && s > tide.start - 700 && s < tide.end + 120;
    aurora.amount.value = late ? 1 : 0;
    const swim = late ? (s - midnight.start - 160) / 1150 : -1;
    whale.amount.value = swim > 0 && swim < 1 ? Math.min(1, swim * 6, (1 - swim) * 5) : 0;
    whale.mesh.visible = whale.amount.value > 0.01;
    if (whale.mesh.visible) { // it is slower than the train: comes up ahead on the left, falls behind on the right-hand turn of the head
      const at = s + lerp(330, -10, swim), side = lerp(74, 40, swim);
      route.position(at, whale.mesh.position, leg); route.vec(route.fwd, at, V, leg);
      whale.mesh.position.x += V.z * side; whale.mesh.position.z -= V.x * side; whale.mesh.position.y += lerp(20, 2, swim);
      whale.mesh.lookAt(whale.mesh.position.x - V.x, whale.mesh.position.y - V.y * 0.7, whale.mesh.position.z - V.z);
      whale.mesh.updateMatrixWorld(true);
    }

    // Water, sparks, wind
    let wake = 0;
    for (const m of splashes) wake = Math.max(wake, window01(s, m.s - 8, m.len + 40, 25));
    spray.wake.value = wake; spray.waterY.value = atNight ? -2.1 : LAKE.y;
    spray.crownAge.value += dt * rate;
    const landed = marks.some((m) => m.type === 'boom' && !m.jump && s > m.s && s < m.s + 90);
    spray.sparks.value = kind === KIND.rail ? (landed ? 1 : boosting ? 0.5 : clamp((speed - 72) / 60, 0, 0.35)) : 0;
    wind = ease(wind, inWarp ? 0 : kind === KIND.air ? 1 : clamp((speed - 60) / 70, 0, 0.55), 3);
    spray.wind.value = wind;

    if (late && s > show && fireworks.start.value < 0) fireworks.start.value = clock;
    fireworks.mesh.visible = fireworks.start.value >= 0;
    if (fireworks.mesh.visible && clock > popAt) { popAt = clock + 0.28 + Math.random() * 0.4; audio.play('pop', 0.5 + Math.random() * 0.6); }

    // The lens
    const u = post.u, fast = clamp((speed * (1 + boost * 0.3) - 38) / 75, 0, 1);
    u.blur.value = ease(u.blur.value, (front ? 0.13 : view === 'chase' ? 0.075 : 0.02) * fast * fast * comfort.blur + (inWarp ? 0.05 * comfort.blur : 0) + thrust * 0.02 * comfort.blur, 5);
    u.lines.value = ease(u.lines.value, front || view === 'chase' ? clamp((speed - 74) / 50, 0, 1) * 0.5 * Math.min(1, comfort.blur) + boost * 0.35 * comfort.blur : 0, 4);
    u.linesColor.value.copy(themeColor.copy(THEMES[code][1]).lerp(white, 0.5));
    u.warp.value = ease(u.warp.value, inWarp ? Math.min(1, comfort.blur) : 0, 3);
    u.vignette.value = ease(u.vignette.value, clamp(rig.spin * comfort.vignette, 0, 0.85), 3);
    flash *= Math.exp(-dt * 3.4);
    if (flash > 0.004) { u.flash.value = Math.min(1, flash); } else u.flash.value = 0;
    u.drops.value = Math.max(0, u.drops.value - dt * rate / 4.5);
    const roar = tide.group.visible ? window01(s, tide.start, tide.end - tide.start, 90) : 0; // the walls of the river
    return { slow, kind, water: Math.max(wake, roar), thrust, inWarp, late };
  }

  function slowAt(s) {
    for (const m of slows) if (s > m.s && s < m.s + m.len) return lerp(1, m.k, smooth(window01(s, m.s, m.len, m.len * 0.22)));
    return 1;
  }
  const musicAt = (s) => { let part = 'station'; for (const m of music) if (m.s <= s) part = m.part; return part; };

  return {
    track, gates, crystals, portals, warp, horizon, aurora, fireworks, whale, ufo, spray, tide, train, marks,
    update, reset, fire, slowAt, musicAt, kindAt,
    flash: flashNow
  };
}

export { createShow };
