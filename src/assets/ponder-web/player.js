import { Renderer } from './renderer.js';
import { add, chapters, clamp, sample, seconds } from './scene.js';

const byId = id => document.getElementById(id);
const storyboards = byId('storyboard'), viewport = byId('viewport'), toggle = byId('toggle');
const seek = byId('seek'), time = byId('time'), status = byId('status'), resetView = byId('reset-camera');
const overlay = byId('effects'), pen = overlay.getContext('2d');
const callouts = new Map();
const colors = { WHITE: '#fffbdc', RED: '#ff9fa4', GREEN: '#b8d78a', BLUE: '#a5b0d7',
  FAST: '#ffaaed', MEDIUM: '#8ec2ff', SLOW: '#a8ff9d' };
const precision = tick => seconds(tick) + '.' + String(Math.round(tick % 20 * 5)).padStart(2, '0');
const prefersStill = matchMedia('(prefers-reduced-motion: reduce)');

let scenes, renderer, scene, controls = [], tick = 0, yawOffset = 0, playing = false, drawId = 0, previousTime = 0;
let drag;

function image(source) {
  const img = new Image();
  img.src = source;
  return img.decode().then(() => img);
}

async function start() {
  const [data, texture] = await Promise.all([
    fetch('./scenes.json').then(response => {
      if (!response.ok) throw new Error('The storyboard pack could not be loaded.');
      return response.json();
    }),
    image('./textures.png'),
  ]);
  if (data.format !== 1 || !data.scenes.length) throw new Error('Unsupported storyboard pack.');
  scenes = data.scenes;
  renderer = new Renderer(byId('world'), data.meshes, texture);
  for (const entry of scenes) storyboards.add(new Option(entry.title, entry.id));
  const saved = new URLSearchParams(location.search);
  const sceneId = saved.get('scene');
  storyboards.value = scenes.some(entry => entry.id === sceneId) ? sceneId : scenes[0].id;
  storyboards.disabled = false;
  status.hidden = true;
  byId('player').hidden = false;
  selectScene(saved.has('tick') ? Number(saved.get('tick')) || 0 : undefined);
  new ResizeObserver(requestDraw).observe(viewport);
  viewport.addEventListener('keydown', keyboard);
  document.fonts.ready.then(requestDraw);
}

function selectScene(startAt) {
  pause();
  scene = scenes.find(entry => entry.id === storyboards.value);
  document.title = scene.title + ' · Ponder';
  yawOffset = 0;
  resetView.hidden = true;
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

function jump(value, share = false) {
  tick = clamp(value, 0, scene.duration);
  if (share) {
    const parameters = new URLSearchParams({ scene: scene.id, tick: String(Math.floor(tick)) });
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

function draw(now) {
  drawId = 0;
  if (playing && previousTime) tick = Math.min(tick + Math.min(now - previousTime, 100) / 50, scene.duration);
  if (playing && tick >= scene.duration) pause();
  previousTime = playing ? now : 0;
  const frame = sample(scene, tick);
  renderer.draw(scene, frame, tick, yawOffset);
  annotate(frame);
  seek.value = Math.floor(tick);
  seek.setAttribute('aria-valuetext', precision(Math.floor(tick)));
  time.value = precision(Math.floor(tick)) + ' / ' + precision(scene.duration);
  const active = controls.findLast(chapter => chapter.tick <= tick);
  for (const { marker, button, tick: chapterTick } of controls) {
    for (const element of [marker, button]) element.setAttribute('aria-current', String(active?.tick === chapterTick));
  }
  if (playing) requestDraw();
}

function annotate(frame) {
  const { width, height } = viewport.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(width * dpr), h = Math.round(height * dpr);
  if (overlay.width !== w || overlay.height !== h) [overlay.width, overlay.height] = [w, h];
  pen.setTransform(dpr, 0, 0, dpr, 0, 0);
  pen.clearRect(0, 0, width, height);
  drawEffects(frame);

  const active = new Set();
  for (const text of frame.texts) {
    const key = text.tick + ':' + text.text;
    active.add(key);
    let box = callouts.get(key);
    if (!box) {
      box = document.createElement('div');
      box.className = 'callout';
      box.style.setProperty('--tint', colors[text.color] ?? colors.WHITE);
      box.textContent = text.text;
      byId('callouts').append(box);
      callouts.set(key, box);
    }
    const [x, y] = renderer.project(text.point);
    const left = clamp(text.near ? x + width * .09 : width * .72, 10, width - box.offsetWidth - 12);
    const top = clamp(y - box.offsetHeight * .42, 9, height - box.offsetHeight - 12);
    box.style.transform = `translate(${left}px, ${top}px)`;
    box.style.opacity = text.fade;
    pen.globalAlpha = text.fade;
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
  pen.globalAlpha = 1;
}

function drawEffects(frame) {
  for (const { pos, effect, age } of frame.effects) {
    const center = add(pos, [.5, effect === 'success' ? .85 : .5, .5]);
    const block = frame.blocks.find(block => block.pos.every((value, i) => value === pos[i]));
    const direction = block?.speed < 0 ? -1 : 1;
    const axis = block?.model.axis;
    pen.globalAlpha = clamp((20 - age) / 8);
    pen.fillStyle = effect === 'success' ? '#b9f08f' : effect === 'direction'
      ? (direction > 0 ? '#eb5e0b' : '#1687a7') : Math.abs(block?.speed ?? 0) >= 30 ? '#0084ff' : '#22ff22';
    for (let i = 0; i < (effect === 'success' ? 8 : 20); i++) {
      const angle = i * 2.4 + age * .12 * direction;
      const radius = effect === 'success' ? .2 + (i % 5) * .09 : .25 + age * .023;
      const c = Math.cos(angle) * radius, s = Math.sin(angle) * radius;
      const point = effect === 'success' ? [c, age * .032 + (i % 3) * .12, s]
        : axis === 'x' ? [0, c, s] : axis === 'y' ? [c, 0, s] : [c, s, 0];
      const [x, y] = renderer.project(add(center, point));
      pen.fillRect(x, y, 2, 2);
    }
  }
  pen.globalAlpha = 1;
}

function keyboard(event) {
  if (![' ', 'ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === ' ') playing ? pause() : play();
  else {
    pause();
    jump(event.key === 'Home' ? 0 : tick + (event.key === 'ArrowLeft' ? -20 : 20), true);
  }
}

storyboards.addEventListener('change', () => {
  selectScene();
  const parameters = new URLSearchParams({ scene: scene.id });
  history.replaceState(null, '', '?' + parameters);
});
toggle.addEventListener('click', () => playing ? pause() : play());
byId('restart').addEventListener('click', () => { jump(0, true); play(); });
seek.addEventListener('input', () => { pause(); jump(Number(seek.value), true); });
resetView.addEventListener('click', () => { yawOffset = 0; resetView.hidden = true; requestDraw(); });
viewport.addEventListener('pointerdown', event => {
  if (event.target === resetView) return;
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

start().catch(error => { status.textContent = error.message; });
