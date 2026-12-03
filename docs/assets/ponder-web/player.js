import { installNavigation } from './navigation.js';
import { Renderer } from './renderer.js';
import { add, chapters, clamp, sample, seconds } from './scene.js';

const byId = id => document.getElementById(id);
const viewport = byId('viewport'), toggle = byId('toggle');
const seek = byId('seek'), time = byId('time'), status = byId('status'), resetView = byId('reset-camera');
const overlay = byId('effects'), pen = overlay.getContext('2d');
const inspector = byId('inspect-blocks'), inspection = byId('inspect-result');
const callouts = new Map();
const colors = { WHITE: '#fffbdc', RED: '#ff9fa4', GREEN: '#b8d78a', BLUE: '#a5b0d7',
  FAST: '#ffaaed', MEDIUM: '#8ec2ff', SLOW: '#a8ff9d' };
const precision = tick => seconds(tick) + '.' + String(Math.round(tick % 20 * 5)).padStart(2, '0');
const prefersStill = matchMedia('(prefers-reduced-motion: reduce)');

let scenes, renderer, animatedRenderer, previewRequest, scene, previewFrame, component, catalog, navigation, activation = 0;
let controls = [], tick = 0, yawOffset = 0, playing = false, drawId = 0, previousTime = 0;
let drag;

function image(source) {
  const img = new Image();
  img.src = source;
  return img.decode().then(() => img);
}

async function json(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Ponder data could not be loaded.');
  return response.json();
}

async function start() {
  const [data, texture, index] = await Promise.all([json('./scenes.json'), image('./textures.png'), json('./catalog.json')]);
  if (data.format !== 1 || !data.scenes.length || !index.components.length) throw new Error('Unsupported storyboard pack.');
  scenes = new Map(data.scenes.map(entry => [entry.id, entry]));
  catalog = index;
  animatedRenderer = new Renderer(byId('world'), data.meshes, texture);
  status.hidden = true;
  byId('library').hidden = false;
  byId('player').hidden = false;
  navigation = installNavigation(index, selectScene);
  new ResizeObserver(requestDraw).observe(viewport);
  viewport.addEventListener('keydown', keyboard);
  document.fonts.ready.then(requestDraw);
}

function loadPreviews() {
  previewRequest ??= Promise.all([json('./previews.json'), image('./preview-textures.png')])
    .then(([pack, texture]) => ({ ...pack, renderer: new Renderer(byId('preview-world'), pack.meshes, texture) }))
    .catch(error => { previewRequest = undefined; throw error; });
  return previewRequest;
}

async function selectScene(meta, item, startAt) {
  const request = ++activation;
  pause();
  scene = undefined;
  previewFrame = undefined;
  component = item;
  yawOffset = 0;
  setInspecting(false);
  resetView.hidden = true;
  for (const box of callouts.values()) box.remove();
  callouts.clear();
  pen.clearRect(0, 0, overlay.width, overlay.height);
  byId('transport').hidden = !meta.animated;
  byId('timeline-chapters').hidden = !meta.animated;
  byId('preview-notes').hidden = meta.animated || !meta.notes.length;
  byId('world').hidden = !meta.animated;
  byId('preview-world').hidden = true;
  byId('scene-mode').textContent = meta.animated ? 'Interactive animation' : 'Loading schematic preview…';
  document.title = meta.title + ' · Ponder';
  byId('notes').replaceChildren(...meta.notes.map(note => {
    const entry = document.createElement('li');
    entry.textContent = note;
    return entry;
  }));
  if (!meta.animated) {
    try {
      const pack = await loadPreviews();
      if (request !== activation) return;
      const source = pack.scenes[meta.path];
      scene = source;
      renderer = pack.renderer;
      byId('preview-world').hidden = false;
      tick = 0;
      byId('scene-mode').textContent = 'Schematic preview' + (meta.notes.length ? ' · original notes' : '') +
        (source.omitted ? ` · ${source.omitted} game-rendered elements omitted` : '');
      previewFrame = {
        blocks: source.blocks.map(([x, y, z, model]) => ({
          pos: [x, y, z], model: pack.models[model - 1], opacity: 1, offset: [0, 0, 0], speed: 0,
        })),
        sections: new Map(), yaw: 145, texts: [], effects: [],
      };
      requestDraw();
    } catch {
      if (request === activation) byId('scene-mode').textContent = 'The schematic preview failed to load.';
    }
    return;
  }
  scene = scenes.get(meta.id);
  renderer = animatedRenderer;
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
  setInspecting(false);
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
  if (!scene) return;
  if (previewFrame) {
    renderer.draw(scene, previewFrame, 0, yawOffset);
    return;
  }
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
      const sprite = catalog.itemSprites?.[text.item];
      if (sprite != null) {
        const icon = document.createElement('span');
        const { image, columns, rows } = catalog.iconAtlas;
        icon.className = 'control-item';
        icon.style.backgroundImage = `url("${image}")`;
        icon.style.backgroundSize = columns * 20 + 'px ' + rows * 20 + 'px';
        icon.style.backgroundPosition = -sprite % columns * 20 + 'px ' + -Math.floor(sprite / columns) * 20 + 'px';
        box.prepend(icon);
      }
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
    const fragments = effect === 'success' || effect === 'debris';
    const block = frame.blocks.find(block => block.pos.every((value, i) => value === pos[i]));
    const direction = block?.speed < 0 ? -1 : 1;
    const axis = block?.model.axis;
    pen.globalAlpha = clamp((20 - age) / 8);
    pen.fillStyle = effect === 'debris' ? '#9c7852' : effect === 'success' ? '#b9f08f' : effect === 'direction'
      ? (direction > 0 ? '#eb5e0b' : '#1687a7') : Math.abs(block?.speed ?? 0) >= 30 ? '#0084ff' : '#22ff22';
    for (let i = 0; i < (fragments ? 8 : 20); i++) {
      const angle = i * 2.4 + age * .12 * direction;
      const radius = fragments ? .2 + (i % 5) * .09 : .25 + age * .023;
      const c = Math.cos(angle) * radius, s = Math.sin(angle) * radius;
      const point = fragments ? [c, age * .032 + (i % 3) * .12, s]
        : axis === 'x' ? [0, c, s] : axis === 'y' ? [c, 0, s] : [c, s, 0];
      const [x, y] = renderer.project(add(center, point));
      pen.fillRect(x, y, 2, 2);
    }
  }
  pen.globalAlpha = 1;
}

function keyboard(event) {
  if (!scene || previewFrame || ![' ', 'ArrowLeft', 'ArrowRight', 'Home'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === ' ') playing ? pause() : play();
  else {
    pause();
    jump(event.key === 'Home' ? 0 : tick + (event.key === 'ArrowLeft' ? -20 : 20), true);
  }
}

function setInspecting(active) {
  if (active) pause();
  inspector.setAttribute('aria-pressed', String(active));
  viewport.classList.toggle('inspecting', active);
  inspection.textContent = active ? 'Select a block in the scene.' : '';
}

function inspectAt(event) {
  const bounds = viewport.getBoundingClientRect();
  const item = scene && renderer.pick(event.clientX - bounds.left - viewport.clientLeft,
    event.clientY - bounds.top - viewport.clientTop);
  return item?.startsWith('create:') ? item.slice(7) : item;
}

inspector.addEventListener('click', () => setInspecting(inspector.getAttribute('aria-pressed') !== 'true'));
toggle.addEventListener('click', () => playing ? pause() : play());
byId('restart').addEventListener('click', () => { jump(0, true); play(); });
seek.addEventListener('input', () => { pause(); jump(Number(seek.value), true); });
resetView.addEventListener('click', () => { yawOffset = 0; resetView.hidden = true; requestDraw(); });
viewport.addEventListener('pointerdown', event => {
  if (event.target === resetView) return;
  if (viewport.classList.contains('inspecting')) {
    const item = inspectAt(event);
    if (!navigation.openComponent(item)) inspection.textContent = item
      ? 'No Create storyboard for ' + item.split(':').at(-1).replaceAll('_', ' ') + '.'
      : 'Select a block in the scene.';
    return;
  }
  drag = { start: event.clientX, yaw: yawOffset };
  viewport.setPointerCapture(event.pointerId);
});
viewport.addEventListener('pointermove', event => {
  if (viewport.classList.contains('inspecting')) {
    const item = navigation.getComponent(inspectAt(event));
    inspection.textContent = item ? 'Open Ponder for ' + item.name : 'Select a block in the scene.';
    return;
  }
  if (!drag) return;
  yawOffset = drag.yaw + (event.clientX - drag.start) * .55;
  resetView.hidden = Math.abs(yawOffset) < .1;
  requestDraw();
});
viewport.addEventListener('lostpointercapture', () => { drag = undefined; });

start().catch(error => { status.textContent = error.message; });
