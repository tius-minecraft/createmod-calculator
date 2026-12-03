export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const add = (a, b) => a.map((v, i) => v + b[i]);
export const scale = (point, factor) => point.map(v => v * factor);
const zero = [0, 0, 0];
const center = (a, b) => a.slice(0, 3).map((v, i) => (v + b[i] + 1) / 2);
const selects = (region, point) => point.every((v, i) => v >= Math.min(region[i], region[i + 3])
  && v <= Math.max(region[i], region[i + 3]));
const same = (a, b) => a.every((v, i) => v === b[i]);

function tweenValue(value, delta, tick, action) {
  const progress = action.duration ? clamp((tick - action.tick) / action.duration) : 1;
  return add(value, scale(delta, progress));
}

function dial(speed) {
  const rpm = Math.abs(speed);
  if (rpm < 30) return rpm / 30 * .45;
  if (rpm < 100) return .45 + (rpm - 30) / 70 * .3;
  return .75 + (rpm - 100) / 156 * .375;
}

export function sample(scene, tick) {
  const blocks = scene.blocks.map(block => ({ ...block, section: 0, opacity: 0, offset: zero,
    dial: dial(block.speed), shown: false }));
  const sections = new Map();
  const texts = [];
  const effects = [];
  let yaw = 145;
  for (const action of scene.actions) {
    const age = tick - action.tick;
    if (age < 0) break;

    switch (action.op) {
      case 'show':
      case 'hide': {
        const show = action.op === 'show';
        const opacity = show ? 1 - (1 - clamp(age / 15)) ** 2 : (1 - clamp(age / 15)) ** 2;
        for (const block of blocks) {
          if (block.section || !selects(action.region, block.pos) || (show && block.shown)) continue;
          block.shown = show;
          block.opacity = opacity;
          block.offset = scale(action.direction, (show ? 1 : -1) * (1 - opacity) / 2);
        }
        break;
      }
      case 'section':
        sections.set(action.section, { origin: center(action.region, action.region.slice(3)), offset: zero, rotation: zero });
        for (const block of blocks) {
          if (!selects(action.region, block.pos)) continue;
          const opacity = action.direction ? 1 - (1 - clamp(age / 15)) ** 2 : 1;
          const offset = action.direction ? scale(action.direction, (1 - opacity) / 2) : zero;
          Object.assign(block, { section: action.section, opacity, offset });
        }
        break;
      case 'move':
      case 'rotate': {
        const section = sections.get(action.section);
        const key = action.op === 'move' ? 'offset' : 'rotation';
        section[key] = tweenValue(section[key], action.delta, tick, action);
        break;
      }
      case 'block': {
        const block = blocks.find(block => same(block.pos, action.pos));
        if (block) {
          block.model = action.model;
          if (action.resetSpeed) block.speed = 0;
        }
        break;
      }
      case 'speed':
        for (const block of blocks) {
          if (!selects(action.region, block.pos)) continue;
          block.dial = dial(action.speed) + (block.dial - dial(action.speed)) * .8 ** age;
          block.speed = action.speed;
        }
        break;
      case 'camera':
        yaw += action.degrees * (1 - .9 ** age);
        break;
      case 'text':
      case 'control': {
        const fade = clamp(Math.min(age / 5, (action.duration + 10 - age) / 5)) ** 2;
        if (fade > 0) texts.push({ ...action, fade });
        break;
      }
      case 'effect':
        if (age < 20) effects.push({ ...action, age });
        break;
    }
  }
  return { blocks, texts, effects, sections, yaw };
}

export const seconds = tick => {
  const value = Math.floor(tick / 20);
  return Math.floor(value / 60) + ':' + String(value % 60).padStart(2, '0');
};

export function chapters(scene) {
  const markers = new Map([[0, { tick: 0, label: 'Start', authored: false }]]);
  for (const action of scene.actions) {
    if (action.op !== 'text') continue;
    const tick = Math.min(scene.duration, action.tick + 6);
    markers.set(tick, { tick, label: action.text, authored: scene.keyframes.includes(tick) });
  }
  for (const tick of scene.keyframes) {
    if (!markers.has(tick)) markers.set(tick, { tick, label: 'Keyframe', authored: true });
  }
  return [...markers.values()].sort((a, b) => a.tick - b.tick);
}
