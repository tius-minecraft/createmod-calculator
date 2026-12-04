import { installNavigation } from './navigation.js?v=7';
import { chapters, clamp, seconds } from './scene.js?v=7';
import { CaptureRenderer, captureChunkAt, loadCapture, loadCaptureCatalog } from './capture-player.js?v=7';

const byId = id => document.getElementById(id);
const viewport = byId('viewport'), toggle = byId('toggle');
const seek = byId('seek'), time = byId('time'), resetView = byId('reset-camera');
const overlay = byId('effects'), pen = overlay.getContext('2d');
const captureCanvas = byId('capture-world');
const callouts = new Map();
const colors = { WHITE: '#fffbdc', RED: '#ff9fa4', GREEN: '#b8d78a', BLUE: '#a5b0d7',
  FAST: '#ffaaed', MEDIUM: '#8ec2ff', SLOW: '#a8ff9d', INPUT: '#83c8f2', OUTPUT: '#f5ba6a', BLACK: '#140e18' };
const precision = tick => seconds(tick) + '.' + String(Math.round(tick % 20 * 5)).padStart(2, '0');
const prefersStill = matchMedia('(prefers-reduced-motion: reduce)');

let renderer, scene, component, catalog, captureCatalog;
let captureRequest, captureChunk, requestedChunk, activation = 0;
const captureStatus = 'Recorded from Create · 20 frames per second';
let controls = [], tick = 0, yawOffset = 0, playing = false, drawId = 0, previousTime = 0;
let drag;

export async function start() {
  const [index, recordings] = await Promise.all([
    fetch('./catalog.json?v=7').then(response => {
      if (!response.ok) throw new Error('Ponder catalog could not be loaded.');
      return response.json();
    }),
    loadCaptureCatalog(),
  ]);
  if (!index.components.length || !recordings) throw new Error('The Ponder catalog is unavailable.');
  catalog = index;
  captureCatalog = recordings;
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(requestDraw).observe(viewport);
  else window.addEventListener('resize', requestDraw);
  viewport.addEventListener('keydown', keyboard);
  byId('library').hidden = false;
  byId('player').hidden = false;
  try {
    installNavigation(index, selectScene);
  } catch (error) {
    byId('library').hidden = true;
    byId('player').hidden = true;
    throw error;
  }
  document.fonts?.ready.then(requestDraw);
}

async function selectScene(meta, item, startAt) {
  const request = ++activation;
  captureRequest?.abort();
  requestedChunk = undefined;
  captureChunk = undefined;
  pause();
  scene = undefined;
  component = item;
  yawOffset = 0;
  resetView.hidden = true;
  for (const box of callouts.values()) box.remove();
  callouts.clear();
  pen?.clearRect(0, 0, overlay.width, overlay.height);
  byId('transport').hidden = true;
  byId('timeline-chapters').hidden = true;
  captureCanvas.hidden = true;
  byId('scene-mode').textContent = 'Loading recorded frames…';
  document.title = meta.title + ' · Ponder';
  const recorded = captureCatalog.scenes.get(meta.id);
  try {
    if (!recorded) throw new Error('This storyboard has no recording.');
    captureRequest = new AbortController();
    const chunk = captureChunkAt(recorded, clamp(startAt ?? (prefersStill.matches ? 15 : 0), 0, recorded.duration));
    const capture = await loadCapture(captureCatalog, chunk, captureRequest.signal);
    if (request !== activation) return;
    renderer ??= new CaptureRenderer(captureCanvas);
    renderer.load(capture, captureCatalog.materials);
    captureChunk = chunk;
    scene = { ...recorded, id: meta.id, actions: recorded.captions.filter(entry => entry.label.kind === 'text')
      .map(entry => ({ op: 'text', tick: Math.max(0, entry.start - 6), text: entry.label.text })) };
  } catch (error) {
    if (request === activation) sceneError(error);
    return;
  }
  byId('transport').hidden = false;
  byId('timeline-chapters').hidden = false;
  captureCanvas.hidden = false;
  byId('scene-mode').textContent = captureStatus;
  document.title = scene.title + ' · Ponder';
  seek.max = scene.duration;
  const markers = byId('markers'), list = byId('chapters');
  markers.replaceChildren();
  list.replaceChildren();
  controls = chapters(scene).map(chapter => {
    const label = precision(chapter.tick) + ' · ' + chapter.label;
    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'marker' + (chapter.authored ? ' authored' : '');
    marker.style.left = 100 * chapter.tick / scene.duration + '%';
    marker.setAttribute('aria-label', label);
    marker.title = chapter.authored ? 'Ponder keyframe · ' + label : label;
    marker.addEventListener('click', () => jump(chapter.tick, true));
    markers.append(marker);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chapter' + (chapter.authored ? ' authored' : '');
    const stamp = document.createElement('time');
    stamp.textContent = precision(chapter.tick);
    const caption = document.createElement('span');
    caption.textContent = chapter.label;
    button.append(stamp, caption);
    button.addEventListener('click', () => jump(chapter.tick, true));
    const li = document.createElement('li');
    li.append(button);
    list.append(li);
    return { tick: chapter.tick, marker, button };
  });
  jump(startAt ?? (prefersStill.matches ? 15 : 0));
  if (startAt === undefined && !prefersStill.matches) play();
}

function sceneError(error) {
  scene = undefined;
  byId('scene-mode').textContent = error.message === 'Ponder needs WebGL.'
    ? 'WebGL is unavailable on this device.' : error.message;
  console.error('Ponder scene could not load', error);
}

function jump(value, share = false) {
  tick = clamp(value, 0, scene.duration);
  if (share) {
    const parameters = new URLSearchParams({ component, scene: scene.id, tick: String(Math.floor(tick)) });
    history.replaceState(null, '', '?' + parameters);
  }
  requestDraw();
}

function pause() {
  playing = false;
  previousTime = 0;
  toggle.textContent = 'Play';
}

function play() {
  if (tick >= scene.duration) tick = 0;
  playing = true;
  previousTime = 0;
  toggle.textContent = 'Pause';
  requestDraw();
}

function requestDraw() {
  if (!drawId && renderer && scene) drawId = requestAnimationFrame(draw);
}

function requestCaptureChunk(chunk) {
  if (requestedChunk === chunk) return;
  captureRequest?.abort();
  captureRequest = new AbortController();
  const { signal } = captureRequest;
  requestedChunk = chunk;
  byId('scene-mode').textContent = 'Loading recorded frames…';
  loadCapture(captureCatalog, chunk, signal).then(clip => {
    if (signal.aborted) return;
    renderer.load(clip, captureCatalog.materials);
    captureChunk = chunk;
    byId('scene-mode').textContent = captureStatus;
    requestDraw();
  }).catch(error => {
    if (signal.aborted) return;
    pause();
    byId('scene-mode').textContent = error.message;
  }).finally(() => {
    if (!signal.aborted) requestedChunk = undefined;
  });
}

function draw(now) {
  drawId = 0;
  if (!scene) return;
  if (playing && previousTime) tick = Math.min(tick + Math.min(now - previousTime, 100) / 50, scene.duration);
  if (playing && tick >= scene.duration) pause();
  previousTime = playing ? now : 0;
  seek.value = Math.floor(tick);
  seek.setAttribute('aria-valuetext', precision(Math.floor(tick)));
  time.value = precision(Math.floor(tick)) + ' / ' + precision(scene.duration);
  const chunk = captureChunkAt(scene, Math.floor(tick));
  if (chunk !== captureChunk) {
    previousTime = 0;
    requestCaptureChunk(chunk);
    return;
  }
  if (requestedChunk && requestedChunk !== chunk) {
    captureRequest.abort();
    requestedChunk = undefined;
    byId('scene-mode').textContent = captureStatus;
  }
  renderer.draw(scene, null, tick - (captureChunk.start ?? 0), yawOffset, tick);
  annotate(scene.captions.filter(entry => entry.start <= tick && tick < entry.end + 1));
  const active = controls.findLast(chapter => chapter.tick <= tick);
  for (const { marker, button, tick: chapterTick } of controls) {
    for (const element of [marker, button]) element.setAttribute('aria-current', String(active?.tick === chapterTick));
  }
  if (playing) requestDraw();
}

function annotate(captions) {
  const { width, height } = viewport.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(width * dpr), h = Math.round(height * dpr);
  if (overlay.width !== w || overlay.height !== h) [overlay.width, overlay.height] = [w, h];
  pen.setTransform(dpr, 0, 0, dpr, 0, 0);
  pen.clearRect(0, 0, width, height);

  const active = new Set();
  for (const { label: text, start } of captions) {
    const key = start + ':' + text.kind + ':' + text.text;
    active.add(key);
    let box = callouts.get(key);
    if (!box) {
      box = document.createElement('div');
      box.className = 'callout';
      box.style.setProperty('--tint', colors[text.color] ?? colors.WHITE);
      box.textContent = text.text;
      const sprite = catalog.itemSprites?.[text.item];
      if (sprite != null) {
        const icon = document.createElement('span');
        const { image, columns, rows } = catalog.iconAtlas;
        icon.className = 'control-item';
        icon.style.backgroundImage = `url("${image}?v=5")`;
        icon.style.backgroundSize = columns * 20 + 'px ' + rows * 20 + 'px';
        icon.style.backgroundPosition = -sprite % columns * 20 + 'px ' + -Math.floor(sprite / columns) * 20 + 'px';
        box.prepend(icon);
      }
      byId('callouts').append(box);
      callouts.set(key, box);
    }
    const [x, y] = text.point ? renderer.project(text.point) : [width * .5, height * .32];
    const left = clamp(text.near ? x + width * .09 : width * .72, 10, width - box.offsetWidth - 12);
    const top = clamp(y - box.offsetHeight * .42, 9, height - box.offsetHeight - 12);
    box.style.transform = `translate(${left}px, ${top}px)`;
    if (!text.point) continue;
    pen.strokeStyle = colors[text.color] ?? colors.WHITE;
    pen.lineWidth = 1;
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(left >= x ? left : left + box.offsetWidth, clamp(y, top + 5, top + box.offsetHeight - 5));
    pen.stroke();
    pen.fillStyle = pen.strokeStyle;
    pen.fillRect(x - 1.5, y - 1.5, 3, 3);
  }
  for (const [key, box] of callouts) {
    if (!active.has(key)) {
      box.remove();
      callouts.delete(key);
    }
  }
}

function keyboard(event) {
  if (!scene || ![' ', 'ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === ' ') playing ? pause() : play();
  else {
    pause();
    jump(event.key === 'Home' ? 0 : tick + (event.key === 'ArrowLeft' ? -20 : 20), true);
  }
}

toggle.addEventListener('click', () => playing ? pause() : play());
byId('restart').addEventListener('click', () => { jump(0, true); play(); });
seek.addEventListener('input', () => { pause(); jump(Number(seek.value), true); });
resetView.addEventListener('click', () => { yawOffset = 0; resetView.hidden = true; requestDraw(); });
viewport.addEventListener('pointerdown', event => {
  if (!scene || event.target === resetView) return;
  drag = { start: event.clientX, yaw: yawOffset };
  viewport.setPointerCapture(event.pointerId);
});
viewport.addEventListener('pointermove', event => {
  if (!drag) return;
  yawOffset = drag.yaw + (event.clientX - drag.start) * .55;
  resetView.hidden = Math.abs(yawOffset) < .1;
  requestDraw();
});
viewport.addEventListener('lostpointercapture', () => { drag = undefined; });
