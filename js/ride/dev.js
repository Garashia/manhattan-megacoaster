import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildCourse, TUNING } from './course.js';
import { findConflicts } from './clearance.js';

// The builders' view of the course: open the page with ?dev. Riders have no way in, and don't even download this file.
// Shows the room every stretch of track needs, where two come too close, and the course's own dials (course.js TUNING)
// with a preview of the line they would give.

/** ?tune=loopGap:80,diveOffset:20 */
function tuneFrom(params) {
  const tune = {};
  for (const part of (params.get('tune') || '').split(',')) {
    const [key, value] = part.split(':');
    if (!Object.hasOwn(TUNING, key) || !Number.isFinite(parseFloat(value))) continue;
    const [, least, most] = TUNING[key];
    tune[key] = Math.min(most, Math.max(least, parseFloat(value)));
  }
  return tune;
}

const BAD = new THREE.Color(0xff1030), TIGHT = new THREE.Color(0xffb000), FREE = new THREE.Color(0x20e080);
const marginColor = (m, out) => (m < 0 ? out.copy(BAD) : out.copy(TIGHT).lerp(FREE, Math.min(1, m / 8)));

// Hoops of the needed size around the ride line of a leg, tied together by four lines
function envelope(route, leg, margin) {
  const position = [], color = [], c = new THREE.Color();
  const P = new THREE.Vector3(), F = new THREE.Vector3(), U = new THREE.Vector3(), R = new THREE.Vector3(), v = new THREE.Vector3();
  const SIDES = 12, STEP = 6;
  let previous = null;
  for (let i = leg.start; i <= leg.end; i += STEP) {
    P.fromArray(route.pos, i * 3); F.fromArray(route.fwd, i * 3); U.fromArray(route.up, i * 3); R.crossVectors(F, U);
    let least = margin[i];
    for (let k = i; k < Math.min(leg.end, i + STEP); k++) least = Math.min(least, margin[k]);
    marginColor(least, c);
    const ring = [];
    for (let k = 0; k < SIDES; k++) {
      const a = k / SIDES * 2 * Math.PI;
      v.copy(P).addScaledVector(R, Math.cos(a) * route.clear[i] / 2).addScaledVector(U, Math.sin(a) * route.clear[i] / 2);
      ring.push(v.toArray());
    }
    const line = (p, q) => { position.push(...p, ...q); color.push(c.r, c.g, c.b, c.r, c.g, c.b); };
    for (let k = 0; k < SIDES; k++) line(ring[k], ring[(k + 1) % SIDES]);
    if (previous) for (let k = 0; k < SIDES; k += 3) line(previous[k], ring[k]);
    previous = ring;
  }
  return lines(position, color);
}

function lines(position, color) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  const mesh = new THREE.LineSegments(g, new THREE.LineBasicNodeMaterial({ vertexColors: true, fog: false }));
  mesh.frustumCulled = false;
  return mesh;
}

const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };

const STYLE = `
#dev { position: fixed; left: 12px; top: 12px; width: 310px; max-height: calc(100dvh - 90px); overflow: auto; padding: 12px 14px; border-radius: 12px; background: #070b12ee; font: 12px/1.6 system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif; z-index: 5; }
#dev h2 { margin: 0 0 6px; font-size: 13px; } #dev p { margin: 4px 0; opacity: .75; }
#dev .bad { color: #ff6078; font-weight: 700; } #dev .good { color: #48e69a; font-weight: 700; }
#dev button { display: block; width: 100%; margin: 4px 0; padding: 6px 8px; border-radius: 7px; background: #ffffff16; text-align: left; }
#dev button:hover { background: #ffffff2b; } #dev button.conflict { border-left: 3px solid #ff1030; }
#dev label { display: grid; grid-template-columns: 1fr auto; margin: 7px 0 0; } #dev input[type=range] { grid-column: 1 / -1; width: 100%; accent-color: #48e69a; }
#dev label.check { grid-template-columns: auto 1fr; gap: 7px; align-items: center; }`;

function createDevTools({ scene, camera, route, post, canvas, position, go }) {
  document.head.append(el('style', { textContent: STYLE }));
  const group = new THREE.Group();
  group.name = 'RideDev';
  scene.add(group);
  const ball = new THREE.SphereGeometry(1, 16, 12), ballMat = new THREE.MeshBasicNodeMaterial({ color: 0xff1030, transparent: true, opacity: 0.45, depthWrite: false, fog: false });

  const orbit = new OrbitControls(camera, canvas);
  orbit.enabled = false;
  orbit.zoomSpeed = 2;
  const tools = { free: false, update, report: null };
  const eye = new THREE.Vector3(), look = new THREE.Quaternion();

  // --- What is drawn: the course as it runs, or as it would with the dials where they are -------------------------------
  let shown = null;
  function draw(course, report) {
    if (shown) { group.remove(shown); shown.traverse((o) => { if (o.geometry && o.geometry !== ball) o.geometry.dispose(); }); }
    shown = new THREE.Group();
    // One group a leg: they share the streets, each at a time of its own
    for (const leg of course.legs) {
      const part = new THREE.Group();
      part.add(envelope(course, leg, report.margin));
      for (const c of report.conflicts) if (c.a >= leg.start && c.a <= leg.end) {
        const m = new THREE.Mesh(ball, ballMat);
        m.position.fromArray(c.at); m.scale.setScalar(c.need);
        part.add(m);
      }
      shown.add(part);
    }
    group.add(shown);
    group.updateMatrixWorld(true);
    tools.report = report;
  }

  // --- The panel ------------------------------------------------------------------------------------------------------
  const tune = { ...Object.fromEntries(Object.entries(TUNING).map(([k, [v]]) => [k, v])), ...tuneFrom(new URLSearchParams(location.search)) };
  const running = { ...tune };
  const status = el('div'), list = el('div'), where = el('p');
  const freeBox = el('input', { type: 'checkbox', onchange: () => setFree(freeBox.checked) });
  const showBox = el('input', { type: 'checkbox', checked: true, onchange: () => { group.visible = showBox.checked; } });
  const changed = () => Object.keys(tune).filter((k) => tune[k] !== running[k]);
  const asText = () => Object.keys(TUNING).filter((k) => tune[k] !== TUNING[k][0]);

  function setFree(on, target = null) {
    tools.free = orbit.enabled = freeBox.checked = on;
    if (!on) return;
    if (target) { // from behind, down the street the track is in: from the side there is mostly a building in between
      const f = route.vec(route.fwd, target.a, new THREE.Vector3()).setY(0);
      if (f.lengthSq() < 0.1) f.set(0, 0, -1);
      f.normalize();
      orbit.target.fromArray(target.at);
      camera.position.copy(orbit.target).addScaledVector(f, -48).add(new THREE.Vector3(-f.z * 9, 20, f.x * 9));
    } else {
      orbit.target.copy(camera.position).add(new THREE.Vector3(0, 0, -30).applyQuaternion(camera.quaternion));
    }
    camera.up.set(0, 1, 0);
    orbit.update();
    eye.copy(camera.position); look.copy(camera.quaternion);
  }

  function describe(report) {
    const n = report.conflicts.length, tight = report.closest;
    status.replaceChildren(el('span', { className: n ? 'bad' : 'good', textContent: n ? `レールの競合 ${n}か所` : 'レールの競合なし' }),
      tight ? ` · 許容内の最小 ${tight.distance.toFixed(1)}m` : '', changed().length ? el('p', { textContent: '※ 枠線は調整中の値での予測です' }) : '');
    list.replaceChildren(...report.conflicts.map((c) => el('button', { type: 'button', className: 'conflict', textContent: `${c.names.join(' × ')}:${c.distance.toFixed(1)}m(必要 ${c.need}m)· ${c.a}m地点`,
      onclick: () => { go(c.a); setFree(true, c); } })));
    if (tight) list.append(el('button', { type: 'button', textContent: `いちばん近い所を見る(${tight.distance.toFixed(1)}m)`, onclick: () => { go(tight.a); setFree(true, tight); } }));
  }

  let wait = 0;
  const dials = Object.entries(TUNING).map(([key, [value, min, max, step, text]]) => {
    const out = el('output', { textContent: tune[key] });
    const input = el('input', { type: 'range', min, max, step, value: tune[key] });
    input.oninput = () => {
      tune[key] = Number(input.value); out.textContent = input.value;
      clearTimeout(wait);
      wait = setTimeout(() => { const next = buildCourse({ tune }), report = findConflicts(next); draw(next, report); describe(report); }, 120);
    };
    return el('label', { title: `course.js TUNING.${key}(標準 ${value})` }, text, out, input);
  });
  const apply = el('button', { type: 'button', textContent: 'この値で組み直す(再読み込み)', onclick: () => {
    const url = new URL(location.href), keys = asText();
    if (keys.length) url.searchParams.set('tune', keys.map((k) => `${k}:${tune[k]}`).join(',')); else url.searchParams.delete('tune');
    location.href = url.href;
  } });
  const copy = el('button', { type: 'button', textContent: 'course.jsに書く値をコピー', onclick: async () => {
    const text = asText().map((k) => `${k}: ${tune[k]}`).join('\n') || '(標準のまま)';
    try { await navigator.clipboard.writeText(text); copy.textContent = 'コピーしました'; } catch { copy.textContent = text; }
    setTimeout(() => { copy.textContent = 'course.jsに書く値をコピー'; }, 2500);
  } });
  document.body.append(el('section', { id: 'dev' }, el('h2', { textContent: '制作者モード' }), status, list,
    el('label', { className: 'check' }, showBox, 'レールの占有範囲を表示(緑=余裕 橙=近い 赤=競合)'),
    el('label', { className: 'check' }, freeBox, '自由カメラ(ドラッグで回転、ホイールで拡大)'), ...dials, apply, copy, where));

  const first = findConflicts(route);
  draw(route, first);
  describe(first);
  if (first.conflicts.length) console.warn('[course] track conflicts', first.conflicts);

  function update() {
    where.textContent = `現在地 ${Math.round(position())}m / ${route.length}m`;
    const now = route.legs.indexOf(route.legAt(position()));
    shown.children.forEach((part, i) => { part.visible = i === now; });
    if (!tools.free) return;
    camera.position.copy(eye); camera.quaternion.copy(look);
    orbit.update();
    eye.copy(camera.position); look.copy(camera.quaternion);
    if (camera.fov !== 60) { camera.fov = 60; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld(true);
    const u = post.u;
    u.blur.value = u.lines.value = u.vignette.value = u.warp.value = u.drops.value = 0;
  }
  return tools;
}

export { createDevTools, tuneFrom };
