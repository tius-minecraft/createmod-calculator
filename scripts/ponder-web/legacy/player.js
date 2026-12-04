import { installNavigation } from './navigation.js?v=6';
import { Renderer } from './renderer.js?v=5';
import { add, chapters, clamp, sample, seconds } from './scene.js?v=5';
import { sampleMotion } from './motion.js?v=5';
import { CaptureRenderer, captureChunkAt, loadCapture, loadCaptureCatalog } from './capture-player.js?v=6';

const byId = id => document.getElementById(id);
const viewport = byId('viewport'), toggle = byId('toggle');
const seek = byId('seek'), time = byId('time'), resetView = byId('reset-camera');
const overlay = byId('effects'), pen = overlay.getContext('2d');
const inspector = byId('inspect-blocks'), inspection = byId('inspect-result');
const playback = byId('playback-mode'), captureCanvas = byId('capture-world');
const callouts = new Map();
const colors = { WHITE: '#fffbdc', RED: '#ff9fa4', GREEN: '#b8d78a', BLUE: '#a5b0d7',
  FAST: '#ffaaed', MEDIUM: '#8ec2ff', SLOW: '#a8ff9d', INPUT: '#83c8f2', OUTPUT: '#f5ba6a', BLACK: '#140e18' };
const precision = tick => seconds(tick) + '.' + String(Math.round(tick % 20 * 5)).padStart(2, '0');
const prefersStill = matchMedia('(prefers-reduced-motion: reduce)');

let renderer, animationRequest, previewRequest, motionRequest, motionModels, itemAtlas;
let scene, previewFrame, component, catalog, navigation, activation = 0;
let captureCatalog, captureRenderer, captureRequest, captureScene, activeMetadata, captureChunk, requestedChunk;
const captureStatus = 'Recorded from Create · 20 frames per second';
let preferredPlayback = new URLSearchParams(location.search).get('playback') === 'recording' ? 'recording' : 'adapter';
let controls = [], tick = 0, yawOffset = 0, playing = false, drawId = 0, previousTime = 0;
let drag;

function image(source) {
  const img = new Image();
  return new Promise((resolve, reject) => {
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Ponder textures could not be loaded.'));
    img.src = source + '?v=5';
  });
}

async function json(path) {
  const response = await fetch(path + '?v=5');
  if (!response.ok) throw new Error('Ponder data could not be loaded.');
  return response.json();
}

export async function start() {
  const [index, recordings] = await Promise.all([
    json('./catalog.json'),
    playback ? loadCaptureCatalog().catch(() => null) : null
  ]);
  if (!index.components.length) throw new Error('The Ponder catalog is empty.');
  catalog = index;
  captureCatalog = recordings;
  image(index.iconAtlas.image).then(texture => { itemAtlas = texture; requestDraw(); }).catch(() => {});
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(requestDraw).observe(viewport);
  else window.addEventListener('resize', requestDraw);
  viewport.addEventListener('keydown', keyboard);
  byId('library').hidden = false;
  byId('player').hidden = false;
  try {
    navigation = installNavigation(index, selectScene);
  } catch (error) {
    byId('library').hidden = true;
    byId('player').hidden = true;
    throw error;
  }
  document.fonts?.ready.then(requestDraw);
}

function loadAnimations() {
  animationRequest ??= Promise.all([json('./scenes.json'), image('./textures.png')])
    .then(([pack, texture]) => {
      if (pack.format !== 1) throw new Error('Unsupported storyboard pack.');
      return { scenes: new Map(pack.scenes.map(entry => [entry.id, entry])),
        renderer: new Renderer(byId('world'), pack.meshes, texture) };
    }).catch(error => { animationRequest = undefined; throw error; });
  return animationRequest;
}

function loadPreviews() {
  previewRequest ??= Promise.all([json('./previews.json'), image('./preview-textures.png')])
    .then(([pack, texture]) => ({ ...pack, renderer: new Renderer(byId('preview-world'), pack.meshes, texture) }))
    .catch(error => { previewRequest = undefined; throw error; });
  return previewRequest;
}

function loadMotion(file) {
  motionRequest ??= Promise.all([json('./motion/models.json'), image('./motion/textures.png')])
    .then(([pack, texture]) => {
      if (pack.format !== 1) throw new Error('Unsupported motion model pack.');
      return { models: pack.models, renderer: new Renderer(byId('motion-world'), pack.meshes, texture, pack.materials) };
    }).catch(error => { motionRequest = undefined; throw error; });
  return Promise.all([motionRequest, json('./motion/' + file)]);
}

async function selectScene(meta, item, startAt, previousYaw = 0) {
  const request = ++activation;
  captureRequest?.abort();
  requestedChunk = undefined;
  captureChunk = undefined;
  pause();
  scene = undefined;
  renderer = undefined;
  motionModels = undefined;
  previewFrame = undefined;
  captureScene = undefined;
  activeMetadata = meta;
  component = item;
  yawOffset = 0;
  setInspecting(false);
  resetView.hidden = true;
  for (const box of callouts.values()) box.remove();
  callouts.clear();
  pen?.clearRect(0, 0, overlay.width, overlay.height);
  inspector.disabled = true;
  inspector.parentElement.hidden = false;
  byId('transport').hidden = true;
  byId('timeline-chapters').hidden = true;
  byId('preview-notes').hidden = !meta.notes.length;
  byId('world').hidden = true;
  byId('motion-world').hidden = true;
  byId('preview-world').hidden = true;
  if (captureCanvas) captureCanvas.hidden = true;
  const recorded = captureCatalog?.scenes.get(meta.id);
  if (playback) {
    byId('playback-choice').hidden = !recorded;
    playback.value = recorded ? preferredPlayback : 'adapter';
  }
  byId('scene-mode').textContent = meta.animated ? 'Loading animation…' : 'Loading schematic preview…';
  document.title = meta.title + ' · Ponder';
  byId('notes').replaceChildren(...meta.notes.map(note => {
    const entry = document.createElement('li');
    entry.textContent = note;
    return entry;
  }));
  const useRecording = recorded && preferredPlayback === 'recording';
  if (!meta.animated && !useRecording) {
    try {
      const pack = await loadPreviews();
      if (request !== activation) return;
      const source = pack.scenes[meta.path];
      scene = source;
      renderer = pack.renderer;
      inspector.disabled = false;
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
    } catch (error) {
      if (request === activation) sceneError(error);
    }
    return;
  }
  try {
    if (useRecording) {
      captureRequest = new AbortController();
      const chunk = captureChunkAt(recorded, clamp(startAt ?? (prefersStill.matches ? 15 : 0), 0, recorded.duration));
      const capture = await loadCapture(captureCatalog, chunk, captureRequest.signal);
      if (request !== activation) return;
      captureRenderer ??= new CaptureRenderer(captureCanvas);
      captureRenderer.load(capture, captureCatalog.materials);
      captureChunk = chunk;
      captureScene = recorded;
      scene = { ...recorded, id: meta.id, actions: recorded.captions.filter(entry => entry.label.kind === 'text')
        .map(entry => ({ op: 'text', tick: Math.max(0, entry.start - 6), text: entry.label.text })) };
      renderer = captureRenderer;
    } else if (meta.motion) {
      const [pack, timeline] = await loadMotion(meta.motion.file);
      if (request !== activation) return;
      scene = timeline;
      motionModels = pack.models;
      renderer = pack.renderer;
    } else {
      const pack = await loadAnimations();
      if (request !== activation) return;
      scene = pack.scenes.get(meta.id);
      renderer = pack.renderer;
    }
    if (!scene || !pen) throw new Error('The animation is unavailable.');
  } catch (error) {
    if (request === activation) sceneError(error);
    return;
  }
  inspector.disabled = Boolean(captureScene);
  inspector.parentElement.hidden = Boolean(captureScene);
  byId('transport').hidden = false;
  byId('timeline-chapters').hidden = false;
  byId('preview-notes').hidden = true;
  byId(captureScene ? 'capture-world' : meta.motion ? 'motion-world' : 'world').hidden = false;
  byId('scene-mode').textContent = captureScene ? captureStatus
    : meta.motion?.limitations.length ? 'Interactive animation · some in-game effects or models differ' : 'Interactive animation';
  document.title = scene.title + ' · Ponder';
  yawOffset = previousYaw;
  resetView.hidden = Math.abs(yawOffset) < .1;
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
  previewFrame = undefined;
  renderer = undefined;
  byId('scene-mode').textContent = error.message === 'Ponder needs WebGL.'
    ? 'WebGL is unavailable on this device.' : error.message;
  console.error('Ponder scene could not load', error);
}

function jump(value, share = false) {
  tick = clamp(value, 0, scene.duration);
  if (share) {
    const parameters = new URLSearchParams({ component, scene: scene.id, tick: String(Math.floor(tick)) });
    if (captureScene) parameters.set('playback', 'recording');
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

function requestCaptureChunk(chunk) {
  if (requestedChunk === chunk) return;
  captureRequest?.abort();
  captureRequest = new AbortController();
  const { signal } = captureRequest;
  requestedChunk = chunk;
  byId('scene-mode').textContent = 'Loading recorded frames…';
  loadCapture(captureCatalog, chunk, signal).then(clip => {
    if (signal.aborted) return;
    captureRenderer.load(clip, captureCatalog.materials);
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
  if (previewFrame) {
    renderer.draw(scene, previewFrame, 0, yawOffset);
    return;
  }
  if (playing && previousTime) tick = Math.min(tick + Math.min(now - previousTime, 100) / 50, scene.duration);
  if (playing && tick >= scene.duration) pause();
  previousTime = playing ? now : 0;
  seek.value = Math.floor(tick);
  seek.setAttribute('aria-valuetext', precision(Math.floor(tick)));
  time.value = precision(Math.floor(tick)) + ' / ' + precision(scene.duration);
  if (captureScene) {
    const chunk = captureChunkAt(captureScene, Math.floor(tick));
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
  }
  const frame = captureScene ? { effects: [], texts: captureScene.captions
    .filter(entry => entry.start <= tick && tick < entry.end + 1)
    .map(entry => ({ ...entry.label, tick: entry.start, fade: 1 })) }
    : motionModels ? sampleMotion(scene, tick, motionModels) : sample(scene, tick);
  renderer.draw(scene, frame, tick - (captureChunk?.start ?? 0), yawOffset);
  annotate(frame);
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
  drawOutlines(frame.outlines ?? []);
  drawEffects(frame);
  drawSprites(frame.sprites ?? []);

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
    box.style.opacity = text.fade;
    if (!text.point) continue;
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

function drawOutlines(outlines) {
  for (const outline of outlines) {
    const lines = outline.lines ?? [];
    if (outline.box) {
      const [low, high] = outline.box;
      for (let i = 0; i < 8; i++) {
        for (let axis = 0; axis < 3; axis++) {
          if (i & (1 << axis)) continue;
          const corner = bits => low.map((value, a) => bits & (1 << a) ? high[a] : value);
          lines.push([corner(i), corner(i | 1 << axis)]);
        }
      }
    }
    pen.lineWidth = 1.5;
    pen.strokeStyle = colors[outline.color] ?? colors.WHITE;
    pen.globalAlpha = clamp((outline.duration - outline.age) / 4);
    pen.beginPath();
    for (const [a, b] of lines) {
      pen.moveTo(...renderer.project(a));
      pen.lineTo(...renderer.project(b));
    }
    pen.stroke();
  }
  pen.globalAlpha = 1;
}

function drawSprites(sprites) {
  if (!itemAtlas) return;
  const { columns, rows } = catalog.iconAtlas;
  const w = itemAtlas.width / columns, h = itemAtlas.height / rows;
  const size = clamp(renderer.scale * .35, 8, 22);
  pen.imageSmoothingEnabled = false;
  for (const { item, point, meshes } of sprites) {
    if (meshes) continue;
    const cell = catalog.itemSprites[item];
    if (cell == null) continue;
    const [x, y] = renderer.project(point);
    pen.drawImage(itemAtlas, cell % columns * w, Math.floor(cell / columns) * h, w, h,
      x - size / 2, y - size / 2, size, size);
  }
}

function drawEffects(frame) {
  for (const { pos, effect, age } of frame.effects) {
    const center = add(pos, [.5, effect === 'success' ? .85 : .5, .5]);
    const fragments = effect === 'success' || effect === 'debris';
    const block = frame.blocks.find(block => block.pos.every((value, i) => value === pos[i]));
    const direction = block?.speed < 0 ? -1 : 1;
    const axis = block?.model.axis;
    pen.globalAlpha = clamp((20 - age) / 8);
    const palette = { debris: '#9c7852', success: '#b9f08f', direction: direction > 0 ? '#eb5e0b' : '#1687a7',
      redstone: '#e42d17', fluid: '#65b8fb', glue: '#8eee83', transfer: '#eecb93', particle: '#d4d4d4' };
    pen.fillStyle = palette[effect] ?? (Math.abs(block?.speed ?? 0) >= 30 ? '#0084ff' : '#22ff22');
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
playback?.addEventListener('change', async () => {
  if (!activeMetadata) return;
  preferredPlayback = playback.value;
  const expected = activation + 1;
  await selectScene(activeMetadata, component, tick, yawOffset);
  if (scene && expected === activation) jump(tick, true);
});
toggle.addEventListener('click', () => playing ? pause() : play());
byId('restart').addEventListener('click', () => { jump(0, true); play(); });
seek.addEventListener('input', () => { pause(); jump(Number(seek.value), true); });
resetView.addEventListener('click', () => { yawOffset = 0; resetView.hidden = true; requestDraw(); });
viewport.addEventListener('pointerdown', event => {
  if (!renderer || event.target === resetView) return;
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
