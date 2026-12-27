import { THEMES } from './shading.js';

// The little there is to read. Tools hide themselves; the panel closes when the ride is touched.

const $ = (id) => document.getElementById(id);
const store = {
  get(key, fallback) { try { return localStorage.getItem(`megacoaster-${key}`) || fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`megacoaster-${key}`, value); } catch { /* private mode */ } }
};

function createHud(actions) {
  const body = document.body, callout = $('callout'), toast = $('toast'), bar = $('progress').firstElementChild, kmh = $('kmh'), panel = $('panel'), menu = $('menu'), seek = $('seek');
  let sleep = 0, shownSpeed = -1;

  const wake = (ms = 2200) => {
    body.classList.add('awake');
    clearTimeout(sleep);
    sleep = setTimeout(() => { if (panel.hidden) body.classList.remove('awake'); }, ms);
  };
  const openPanel = (open) => { panel.hidden = !open; menu.setAttribute('aria-expanded', String(open)); wake(); };
  const replay = (el, seconds) => {
    el.classList.remove('on');
    void el.offsetWidth; // restart the animation
    if (seconds) el.style.setProperty('--hold', `${seconds}s`);
    el.classList.add('on');
  };

  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') wake(); });
  $('viewport').addEventListener('pointerdown', () => { if (!panel.hidden) openPanel(false); wake(); });
  menu.onclick = () => openPanel(panel.hidden);
  $('play').onclick = () => actions.toggle();
  $('sound').onclick = () => actions.sound();
  $('ride').onclick = () => actions.start();
  $('restart').onclick = () => { openPanel(false); actions.restart(); };
  seek.oninput = () => actions.seek(seek.value / 1000);
  for (const group of panel.querySelectorAll('fieldset')) {
    group.addEventListener('click', (e) => { if (e.target.value) actions.set(group.dataset.setting, e.target.value); });
  }
  // A clicked button mustn't keep the focus, or Space would press it instead of boosting
  document.addEventListener('click', (e) => { if (e.detail > 0) e.target.closest?.('button')?.blur(); });

  return {
    store,
    state(name) { body.dataset.state = name; $('cover').inert = name === 'riding'; },
    loading(text, percent) { $('status').textContent = text; if (percent !== undefined) $('load-progress').value = percent; },
    fail(text) { body.dataset.state = 'loading'; $('cover').inert = false; $('loading').hidden = false; $('ready').hidden = true; $('load-progress').hidden = true; $('status').textContent = text; },
    ready() { $('loading').hidden = true; $('ready').hidden = false; },
    playing(on) { body.classList.toggle('paused', !on); $('play').textContent = on ? '❚❚' : '▶'; $('play').setAttribute('aria-label', on ? '一時停止' : '再開'); },
    sound(on) { $('sound').setAttribute('aria-pressed', String(on)); $('sound').setAttribute('aria-label', on ? '音を切る' : '音を出す'); },
    setting(name, value) { for (const b of panel.querySelectorAll(`[data-setting="${name}"] button`)) b.setAttribute('aria-pressed', String(b.value === value)); },
    title(mark, theme) {
      const [name, sub] = callout.children;
      name.textContent = mark.name; sub.textContent = mark.sub || '';
      const c = `#${THEMES[theme][0].getHexString()}`;
      body.style.setProperty('--accent', c);
      replay(callout, mark.hold || 2.4);
    },
    toast(text) { toast.textContent = text; replay(toast); },
    clear() { callout.classList.remove('on'); toast.classList.remove('on'); },
    update(speed, progress, fps) {
      const v = Math.round(speed * 3.6);
      if (v !== shownSpeed) { shownSpeed = v; kmh.textContent = v; }
      bar.style.transform = `scaleX(${progress.toFixed(4)})`;
      if (!panel.hidden) { if (document.activeElement !== seek || !seek.matches(':active')) seek.value = Math.round(progress * 1000); $('fps').textContent = fps; }
    },
    result(html) { $('result').hidden = false; $('result').replaceChildren(...html); $('ride').textContent = 'もう一回'; }
  };
}

export { createHud };
