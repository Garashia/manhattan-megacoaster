import * as THREE from 'three/webgpu';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { buildCityGrid } from './city-grid.js';
import { buildBoroughs } from './boroughs.js';
import { buildLandmarks } from './landmarks.js';
import { buildCityBlocks } from './buildings.js';
import { buildStreetDetails } from './street-details.js';
import { createTrafficSystem, createHighwayTraffic } from './traffic.js';
import { buildRoadPaint } from './road-paint.js';
import { LightingSystem } from './lighting.js';
import { setupSceneCulling, updateSceneCulling } from './scene-culling.js';
import { buildCourse } from './ride/course.js';
import { KIND, clamp, smooth } from './ride/route.js';
import { createRidePost } from './ride/post.js';
import { CameraRig, COMFORT } from './ride/camera-rig.js';
import { RideAudio } from './ride/audio.js';
import { createShow } from './ride/show.js';
import { createHud } from './ride/hud.js';

// Manhattan Megacoaster: builds the city, then rides the course (ride/course.js) through it.

const params = new URLSearchParams(location.search);

const QUALITY = {
  // scale: 3D resolution against the canvas; pixels: canvas budget; far: draw distance (m)
  lite: { scale: 0.62, minScale: 0.4, upscale: false, samples: 4, taps: 5, auroraSteps: 9, sparks: 150, pixels: 1.1e6, far: 16000, shadows: false },
  standard: { scale: 0.75, minScale: 0.45, upscale: true, samples: 4, taps: 7, auroraSteps: 15, sparks: 260, pixels: 2.2e6, far: 40000, shadows: false },
  high: { scale: 1, minScale: 0.6, upscale: false, samples: 4, taps: 9, auroraSteps: 24, sparks: 320, pixels: 4.2e6, far: 60000, shadows: true }
};
const NO_WEBGPU = 'このブラウザではWebGPUが使えません。最新のChrome / Edge / Safariで、GPUアクセラレーションを有効にして開いてください。';

const TRICKS = ['BARREL ROLL', 'CORKSCREW', 'SPIN x2', '宙返り半ひねり'];

async function main(hud, actions) {
  const preferred = params.get('quality') || hud.store.get('quality', matchMedia('(pointer: coarse)').matches ? 'lite' : 'standard');
  const qualityName = QUALITY[preferred] ? preferred : 'standard', quality = QUALITY[qualityName];
  const stage = async (text, percent) => {
    hud.loading(text, percent);
    if (!document.hidden) await new Promise((r) => { const t = setTimeout(r, 100); requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 0); }); });
  };

  // --- Renderer -------------------------------------------------------------------------------------------------------
  if (!navigator.gpu) throw new Error(NO_WEBGPU);
  const renderer = new THREE.WebGPURenderer({ antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
  try { await renderer.init(); } catch (e) { console.warn(e); throw new Error(NO_WEBGPU); }
  if (!renderer.backend.isWebGPUBackend) throw new Error(NO_WEBGPU);
  const fit = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(quality.pixels / (innerWidth * innerHeight))));
    renderer.setSize(innerWidth, innerHeight);
  };
  fit();
  renderer.shadowMap.enabled = quality.shadows;
  renderer.lighting = new ClusteredLighting(256, 32, 28, 48);
  document.getElementById('viewport').append(renderer.domElement);

  // --- The city -------------------------------------------------------------------------------------------------------
  const scene = new THREE.Scene();
  const lighting = new LightingSystem(scene, renderer);
  lighting.sunLight.castShadow = quality.shadows;
  const camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.12, quality.far);
  await stage('マンハッタンの道路を敷いています…', 8);
  const grid = buildCityGrid(scene);
  // The harbour is two triangles 60 km long: over that span the depth of a pixel can be off by more than the two metres
  // between water and street, and the river shows through 5th Avenue. Smaller triangles, smaller error.
  scene.getObjectByName('ManhattanCityGrid').traverse((o) => {
    if (o.geometry?.parameters?.width !== 60000) return;
    o.geometry.dispose();
    o.geometry = new THREE.PlaneGeometry(60000, 60000, 64, 64).rotateX(-Math.PI / 2);
  });
  await stage('橋と対岸の街を並べています…', 20);
  const boroughs = buildBoroughs(scene, { sidewalks: grid.sidewalks });
  const landmarks = buildLandmarks(scene);
  await stage('ビルを37,353棟建てています…', 30);
  const blocks = buildCityBlocks(scene, landmarks.colliders);
  const colliders = [...landmarks.colliders, ...blocks.colliders, ...boroughs.colliders, ...(grid.colliders || [])];
  await stage('街路樹と街灯を植えています…', 42);
  const street = buildStreetDetails(scene, colliders);
  await stage('タクシーを走らせています…', 54);
  const traffic = createTrafficSystem(scene, grid.sidewalks, [...grid.footprints, ...street.footprints, ...colliders.filter((c) => !c.obb && (c.minY ?? 0) < 3.5)], street.signalIntersections);
  const highway = createHighwayTraffic(scene, grid.highwayLanes);
  buildRoadPaint(scene, traffic.network, grid.roadPaint);
  await stage('見えないものを片付けています…', 62);
  const roots = ['ManhattanCityGrid', 'ManhattanCityBlocks', 'ManhattanStreetDetails', 'ManhattanLandmarks', 'Boroughs', 'RoadMarkings'].map((n) => scene.getObjectByName(n)).filter(Boolean);
  setupSceneCulling(scene, roots, quality.shadows ? lighting.sunLight.shadow : null);

  // --- The ride -------------------------------------------------------------------------------------------------------
  await stage('レールを組み立てています…', 68);
  const dev = params.has('dev') ? await import('./ride/dev.js') : null; // for whoever builds the course; riders never load it
  const route = buildCourse({ tune: dev?.tuneFrom(params) });
  const audio = new RideAudio();
  const post = createRidePost(renderer, scene, camera, quality);
  const rig = new CameraRig(camera, route);
  const show = createShow({ scene, route, lighting, post, audio, rig, quality });
  rig.mode = hud.store.get('view', 'auto');
  rig.comfort = COMFORT[hud.store.get('comfort', 'mild')] ? hud.store.get('comfort', 'mild') : 'mild';
  hud.setting('view', rig.mode); hud.setting('comfort', rig.comfort); hud.setting('quality', qualityName);

  const city = [...roots, traffic.group, highway.group];
  const cityLights = [scene.getObjectByName('StoreClusteredLights'), scene.getObjectByName('StreetClusteredLights')].filter(Boolean);
  const moving = [traffic.group, highway.group, ...cityLights];
  scene.updateMatrixWorld(true);
  scene.matrixWorldAutoUpdate = false;

  // --- State ----------------------------------------------------------------------------------------------------------
  let s = 0, playing = false, riding = false, elapsed = 0, snap = true, markIndex = 0;
  let holding = false, gauge = 1, boosted = 0, tricks = 0, topSpeed = 0;
  const trick = { t: 1, dir: 1, seconds: 0.9 };

  const inAir = () => show.kindAt(s) === KIND.air;
  function seek(to) {
    s = clamp(to, 0, route.length);
    markIndex = route.marks.findIndex((m) => m.s > s);
    if (markIndex < 0) markIndex = route.marks.length;
    snap = true;
    trick.t = 1;
    show.reset(s);
    hud.clear();
  }
  function setPlaying(on) {
    playing = on;
    hud.playing(on);
    audio.suspend(!on);
  }
  function press() {
    if (!riding || !playing || tools?.free) return;
    if (inAir()) {
      if (trick.t >= 1) {
        trick.t = 0; trick.dir = tricks % 2 ? -1 : 1; tricks++;
        audio.play('trick');
        hud.toast(TRICKS[tricks % TRICKS.length]);
      }
    } else holding = true;
  }
  function begin() {
    audio.start();
    seek(0);
    boosted = tricks = topSpeed = 0; gauge = 1;
    riding = true;
    hud.state('riding');
    setPlaying(true);
    const first = route.marks.find((m) => m.type === 'title');
    hud.title(first, 0);
    markIndex = route.marks.indexOf(first) + 1;
  }
  function finish() {
    riding = false; holding = false; playing = false;
    const text = (tag, value) => { const e = document.createElement(tag); e.append(...[].concat(value)); return e; };
    const rank = boosted + tricks * 1.2 > 22 ? 'S' : boosted + tricks * 1.2 > 11 ? 'A' : boosted + tricks > 3 ? 'B' : 'C';
    hud.result([
      text('div', [text('b', `RANK ${rank}`)]),
      text('div', `最高速度 ${Math.round(topSpeed * 3.6)} km/h · 走行 ${(route.length / 1000).toFixed(1)} km · 最高高度 1,400 m`),
      text('div', `ブースト ${boosted.toFixed(1)} 秒 · 空中技 ${tricks} 回`)
    ]);
    hud.state('finished');
  }

  Object.assign(actions, {
    start: begin,
    restart: () => { audio.start(); begin(); },
    toggle: () => { if (riding) setPlaying(!playing); },
    sound: () => { audio.setEnabled(!audio.enabled); hud.sound(audio.enabled); },
    seek: (t) => seek(route.sAtTime(t * route.duration)),
    set(name, value) {
      hud.store.set(name, value);
      if (name === 'quality') {
        if (value === qualityName) return;
        const url = new URL(location.href); url.searchParams.set('quality', value); location.href = url.href;
        return;
      }
      if (name === 'view') rig.mode = value;
      if (name === 'comfort') rig.comfort = value;
      hud.setting(name, value);
      snap = true;
    }
  });
  const viewport = document.getElementById('viewport');
  viewport.addEventListener('pointerdown', (e) => { if (e.button === 0) press(); });
  for (const type of ['pointerup', 'pointercancel', 'blur']) addEventListener(type, () => { holding = false; });
  viewport.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('button, input, a')) return;
    if (e.code === 'Space') { e.preventDefault(); if (e.repeat) return; if (document.body.dataset.state === 'ready' || document.body.dataset.state === 'finished') begin(); else press(); }
    if (e.code === 'KeyP' || e.code === 'Escape') actions.toggle();
    if (e.code === 'KeyM') actions.sound();
    if (e.code === 'KeyV') { const views = ['auto', 'front', 'chase']; actions.set('view', views[(views.indexOf(rig.mode) + 1) % 3]); }
  });
  addEventListener('keyup', (e) => { if (e.code === 'Space') holding = false; });
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); fit(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && riding && playing) setPlaying(false); });

  // --- One step of the ride, without drawing ----------------------------------------------------------------------------
  let simWait = 0, viewInfo = null;
  function advance(dt) {
    elapsed += dt;
    const slow = show.slowAt(s);
    let speed = route.value(route.speed, s) * (riding ? 1 : 0.0001);
    const canBoost = riding && playing && holding && show.kindAt(s) === KIND.rail && gauge > 0;
    if (riding && playing) {
      gauge = clamp(gauge + (canBoost ? -dt / 3.5 : holding ? 0 : dt / 6), 0, 1);
      if (canBoost) { boosted += dt; if (gauge <= 0) holding = false; }
      advance.boost += ((canBoost ? 1 : 0) - advance.boost) * (1 - Math.exp(-dt * 5));
      speed *= 1 + 0.32 * advance.boost;
      s = Math.min(route.length, s + speed * slow * dt);
      topSpeed = Math.max(topSpeed, speed);
      trick.t = Math.min(1, trick.t + dt * Math.max(slow, 0.6) / trick.seconds);
    }
    const leg = route.legAt(s);
    const roll = trick.t < 1 ? trick.dir * 2 * Math.PI * smooth(trick.t) : 0;
    viewInfo = rig.update(dt, { s, leg, speed, clock: elapsed, trick: rig.comfort === 'strong' && rig.view === 'front' ? 0 : roll, slow, snap });
    snap = false;
    while (markIndex < route.marks.length && route.marks[markIndex].s <= s) {
      const m = route.marks[markIndex++];
      if (m.type === 'title') hud.title(m, route.theme[Math.round(m.s)]);
      else show.fire(m, s, speed);
      if (m.type === 'finish') finish();
    }
    const now = show.update(dt, { s, leg, speed, rate: playing || !riding ? slow : 0, playing: playing && riding, view: viewInfo.view, front: viewInfo.front, comfort: viewInfo.comfort, trick: roll, boosting: canBoost });
    tools?.update();
    audio.update(dt, { speed: playing ? speed : 0, rail: now.kind === KIND.rail ? 1 : 0, jet: Math.min(1, now.thrust), water: now.water, slow, part: riding ? show.musicAt(s) : 'station' });

    // The city goes about its business (not while the train is between worlds, or a kilometre up)
    for (const o of city) o.visible = !now.inWarp;
    simWait += dt;
    if (!now.inWarp && simWait >= 1 / 45) {
      const step = Math.min(simWait, 0.06);
      simWait = 0;
      street.signalClock.value = elapsed;
      const low = camera.position.y < 420;
      if (low) traffic.update(step, elapsed, camera.position, null, 'coaster', camera);
      traffic.group.visible = low;
      highway.update(step, camera, null, 'coaster');
      boroughs.update?.(elapsed);
      for (const o of moving) o.updateMatrixWorld(true);
    }
    // Stream the blocks around where the train is going, not where it is
    route.position(s + speed * 1.2, ahead, leg);
    blocks.update(ahead.x, ahead.z);
    blocks.updateLights?.(camera);
    street.update?.(camera);
    show.aurora.follow(camera);
    show.horizon.follow(camera, scene.fog.color);
    show.horizon.mesh.visible = !now.inWarp;
    updateSceneCulling(camera.position);
    lighting.update(camera.position);

    projected.copy(rig.focus).project(camera);
    const f = post.u.focus.value, visible = projected.z > 0 && projected.z < 1 && Math.abs(projected.x) < 1.3 && Math.abs(projected.y) < 1.3 && viewInfo.view !== 'orbit' && viewInfo.view !== 'static';
    f.x += ((visible ? clamp(projected.x * 0.5 + 0.5, 0.3, 0.7) : 0.5) - f.x) * (1 - Math.exp(-dt * 6));
    f.y += ((visible ? clamp(0.5 - projected.y * 0.5, 0.3, 0.7) : 0.5) - f.y) * (1 - Math.exp(-dt * 6));
    post.update(dt);
    hud.update(riding ? speed * slow : 0, route.value(route.time, s) / route.duration, fpsText);
  }
  advance.boost = 0;
  let tools = null;
  const ahead = new THREE.Vector3(), projected = new THREE.Vector3();
  let fpsText = '';

  // --- Compile everything behind the cover, so no shader is met for the first time at 300 km/h ----------------------------
  await stage('シェーダーを仕込んでいます…', 74);
  seek(0);
  advance(0.016);
  await warmUp({ renderer, scene, camera, post, onProgress: (f) => hud.loading(`シェーダーを仕込んでいます… ${Math.round(f * 100)}%`, 74 + f * 24) });
  advance(0.016);

  // --- Frame loop, with a resolution that gives way before the frame rate does --------------------------------------------
  let last = performance.now(), scale = quality.scale, frames = 0, busy = 0, calm = 0, fpsClock = 0, fpsFrames = 0, ceiling = quality.scale;
  function draw(now) {
    const real = Math.max(0, (now - last) / 1000);
    last = now;
    advance(Math.min(real, 0.05));
    try { post.pipeline.render(); } catch (e) { renderer.setAnimationLoop(null); console.error(e); hud.fail(`描画エラー: ${e.message || e}`); return; }
    if (real > 0 && real < 0.25 && playing) {
      frames++; busy += real;
      if (busy > 1.4) {
        const ms = busy / frames * 1000;
        calm = ms < 17.6 ? calm + busy : 0;
        if (ms > 20.5 && scale > quality.minScale) { ceiling = Math.max(quality.minScale, scale * 0.94); scale = Math.max(quality.minScale, scale * clamp(17 / ms, 0.72, 0.92)); post.setScale(scale); }
        else if (calm > 14 && scale < ceiling - 0.02) { calm = 0; scale = Math.min(ceiling, scale * 1.08); post.setScale(scale); }
        frames = busy = 0;
      }
    }
    fpsClock += real; fpsFrames++;
    if (fpsClock > 0.5) { fpsText = `${Math.round(fpsFrames / fpsClock)} fps · ${Math.round(scale * 100)}%`; fpsClock = fpsFrames = 0; }
  }
  post.pipeline.render();
  await Promise.resolve(renderer.backend.device?.queue.onSubmittedWorkDone()).catch(() => {});
  hud.loading('', 100);
  hud.ready();
  hud.state('ready');
  if (dev) {
    tools = dev.createDevTools({ scene, camera, route, post, canvas: renderer.domElement, position: () => s,
      go(to) { if (!riding) begin(); seek(to); if (playing) setPlaying(false); } });
  }
  if (params.has('debug')) {
    globalThis.__ride = { route, show, rig, post, camera, renderer, scene, audio, tools, seek, advance, begin, press, hold: (on) => { holding = on; }, render: () => post.pipeline.render(), get s() { return s; }, manual() { renderer.setAnimationLoop(null); } };
    if (params.get('debug') === 'manual') return;
  }
  last = performance.now();
  renderer.setAnimationLoop(draw);
}

async function warmUp({ renderer, scene, camera, post, onProgress }) {
  const { scenePass, pipeline } = post;
  // An empty frame sets up the scene pass's render target, so the pipelines compiled below are the ones it asks for
  scene.visible = false;
  pipeline.render();
  scene.visible = true;
  const hidden = [], culled = [], jobs = [], byMaterial = new Map(), seen = new Set();
  scene.traverse((o) => { if (!o.visible && o.name.startsWith('Ride')) { hidden.push(o); o.visible = true; } });
  scene.traverseVisible((o) => {
    if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; }
    if ((!o.isMesh && !o.isLine && !o.isPoints && !o.isSprite) || o.userData.shadowProxy) return;
    const shared = o.userData.sharesPipelineWith || o;
    if (seen.has(shared)) return;
    seen.add(shared);
    if (o.isInstancedMesh || Array.isArray(o.material)) { jobs.push([o]); return; }
    let job = byMaterial.get(o.material);
    if (!job) { byMaterial.set(o.material, (job = [])); jobs.push(job); }
    job.push(o);
  });
  renderer.setRenderTarget(scenePass.renderTarget);
  let next = 0, done = 0;
  const pause = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise((r) => setTimeout(r, 0)));
  const worker = async () => {
    while (next < jobs.length) {
      for (const o of jobs[next++]) {
        await pause();
        try { await renderer.compileAsync(o, camera, scene); } catch (e) { console.warn('[compile]', o.name, e); }
      }
      onProgress(++done / jobs.length);
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  renderer.setRenderTarget(null);
  pipeline.render(); // what compiling alone can't reach
  for (const o of culled) o.frustumCulled = true;
  for (const o of hidden) o.visible = false;
}

const actions = { start() {}, restart() {}, toggle() {}, sound() {}, seek() {}, set() {} };
const hud = createHud(actions);
main(hud, actions).catch((e) => { console.error(e); hud.fail(e.message || String(e)); });
