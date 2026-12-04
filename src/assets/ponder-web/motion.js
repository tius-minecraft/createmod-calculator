import { add, clamp, scale } from './scene.js?v=5';
import { advanceBelts, beltPose, isInSegment, putOnBelt } from './belt.js?v=5';
import { advanceArm, advanceMechanisms, armAngles, chainPoint, chainSpan, frogPose, setMechanismData } from './mechanisms.js?v=5';

const zero = [0, 0, 0];
const key = point => point.join(',');
const smooth = value => 1 - (1 - clamp(value)) ** 2;
const stateByScene = new WeakMap();

function center(cells, blocks) {
  if (!cells.length) return zero;
  return [0, 1, 2].map(axis => {
    const coordinates = cells.map(cell => blocks[cell].pos[axis]);
    return (Math.min(...coordinates) + Math.max(...coordinates) + 1) / 2;
  });
}

function translation(action, age) {
  return scale(action.delta, action.duration ? clamp(age / action.duration) : 1);
}

function changeVisibility(member, action, visible, age) {
  const opacity = action.immediate ? 1 : smooth(age / 15);
  member.shown = visible;
  member.opacity = visible ? opacity : 1 - opacity;
  member.offset = scale(action.direction, (visible ? opacity - 1 : opacity) * .5);
}

function spriteAt(sprite, tick, blocks, indices, models) {
  const age = Math.max(0, tick - sprite.updated);
  const movement = scale(sprite.velocity, age);
  if (sprite.belt) return beltPose(sprite).point;
  if (sprite.group === 'createItemEntity') {
    const friction = (1 - .94 ** age) / .06;
    movement[0] = sprite.velocity[0] * friction;
    movement[2] = sprite.velocity[2] * friction;
    const [x, y, z] = add(sprite.origin, movement);
    const fall = Math.floor(y - .12);
    let floor = .12;
    for (let below = fall; below > fall - 12; below--) {
      const model = models[blocks[indices.get(key([Math.floor(x), below, Math.floor(z)]))]?.model];
      if (model && model.item !== 'minecraft:water' && model.item !== 'minecraft:lava') {
        floor = Math.min(y, below + 1.12);
        break;
      }
    }
    movement[1] = Math.max(y - age * age * .014, floor) - sprite.origin[1];
  }
  return add(sprite.origin, movement);
}

export function sampleMotion(scene, tick, models) {
  if (!stateByScene.has(scene)) {
    stateByScene.set(scene, new Map(scene.blocks.map(({ pos }, index) => [key(pos), index])));
  }
  const indices = stateByScene.get(scene);
  const blocks = scene.blocks.map(block => ({ ...block, data: { ...block.data }, parts: {} }));
  const members = new Map([[0, new Map()]]);
  const sections = new Map();
  const texts = [], effects = [], outlines = [];
  const sprites = new Map();
  let yaw = 145;
  let pointOfInterest;
  let transportTick = 0;
  const editBlock = action => blocks[indices.get(key(action.pos))];
  const actor = block => models[block?.model]?.actor;
  const arms = blocks.filter(block => actor(block)?.type === 'arm');
  const ports = blocks.filter(block => actor(block)?.type === 'frogport');
  const chains = blocks.filter(block => actor(block)?.type === 'chain');
  const packages = chains.flatMap(chain => (chain.data.chainPackages ?? []).map(box => ({ ...box, chain })));
  const chainAt = pos => {
    const block = editBlock({ pos });
    return actor(block)?.type === 'chain' ? block : undefined;
  };
  const world = pos => {
    const block = editBlock({ pos });
    return block?.model == null ? undefined : { speed: block.speed, model: models[block.model] };
  };
  const advance = to => {
    if (to <= transportTick) return;
    advanceBelts(sprites, transportTick, to, world);
    advanceMechanisms(packages, ports, transportTick, to, chainAt);
    for (const arm of arms) advanceArm(arm, actor(arm)?.ceiling, to - transportTick);
    transportTick = to;
  };

  for (const action of scene.actions) {
    const age = tick - action.tick;
    if (age < 0) break;
    advance(action.tick);
    switch (action.op) {
      case 'show':
      case 'hide':
      case 'section':
      case 'merge': {
        if (action.op === 'section') {
          sections.set(action.section, { origin: center(action.cells, blocks), offset: zero, rotation: zero });
          members.set(action.section, new Map());
        }
        const layer = members.get(action.section ?? 0);
        if (!layer) break;
        for (const cell of action.cells) {
          const member = layer.get(cell) ?? { shown: false, opacity: 0, offset: zero };
          const visible = action.op !== 'hide';
          if (action.op === 'section' && action.immediate) members.get(0).delete(cell);
          if (member.shown !== visible) changeVisibility(member, action, visible, age);
          layer.set(cell, member);
        }
        break;
      }
      case 'hideSection':
        for (const member of members.get(action.section)?.values() ?? []) {
          if (member.shown) changeVisibility(member, action, false, age);
        }
        break;
      case 'move':
      case 'rotate': {
        const section = sections.get(action.section);
        const field = action.op === 'move' ? 'offset' : 'rotation';
        if (section) section[field] = add(section[field], translation(action, age));
        break;
      }
      case 'pivot': {
        const section = sections.get(action.section);
        if (section) section.origin = action.point;
        break;
      }
      case 'stabilize': {
        const section = sections.get(action.section);
        if (section) section.stabilize = action.point;
        break;
      }
      case 'camera':
        yaw += action.degrees * (1 - .9 ** age);
        break;
      case 'focus':
        pointOfInterest = action.point;
        break;
      case 'block': {
        const block = editBlock(action);
        if (!block) break;
        block.model = action.model;
        if (action.resetSpeed) {
          block.speed = action.speed ?? 0;
          block.parts = {};
          block.data = action.restoreData ? { ...scene.blocks[indices.get(key(action.pos))].data } : {};
          delete block.fluid;
        }
        break;
      }
      case 'speed':
        for (const cell of action.cells) {
          const block = blocks[cell];
          block.travel = (block.travel ?? 0) + block.speed * (action.tick - (block.speedAt ?? 0));
          block.speedAt = action.tick;
          block.speed = action.speed;
        }
        break;
      case 'part': {
        const block = editBlock(action);
        if (block) {
          const contribution = action.duration ? clamp(age / action.duration) : 1;
          block.parts[action.part] = (block.parts[action.part] ?? 0) + action.delta * contribution;
        }
        break;
      }
      case 'blockData': {
        const block = editBlock(action);
        if (block) {
          setMechanismData(block, action.data, action.tick, packages);
          Object.assign(block.data, action.data, { updatedAt: action.tick });
          if (action.data.animationTicks != null) block.data.animationStartedAt = action.tick;
          if (action.data.fluid) block.fluid = action.data.fluid;
          if (action.data.AnimatedSpeed != null) block.speed = action.data.AnimatedSpeed;
        }
        break;
      }
      case 'text':
      case 'control': {
        const fade = smooth(Math.min(age / 5, (action.duration + 10 - age) / 5));
        if (fade > 0 && action.text) texts.push({ ...action, fade });
        break;
      }
      case 'outline':
        if (age < action.duration) outlines.push({ ...action, age });
        break;
      case 'effect':
        if (age < 20) effects.push({ ...action, age });
        break;
      case 'sprite': {
        const sprite = { ...action, updated: action.tick, origin: action.point, shift: zero };
        if (action.group.startsWith('createItemOnBelt')) putOnBelt(sprite, world);
        sprites.set(action.id, sprite);
        break;
      }
      case 'moveSprite': {
        const sprite = sprites.get(action.id);
        if (sprite) sprite.shift = add(sprite.shift, translation(action, age));
        break;
      }
      case 'rotateSprite': {
        const sprite = sprites.get(action.id);
        if (sprite) sprite.yaw = (sprite.yaw ?? 0) + action.delta * clamp(age / Math.max(1, action.duration));
        break;
      }
      case 'editSprite': {
        const sprite = sprites.get(action.id);
        if (!sprite) break;
        if (action.hide) sprites.delete(action.id);
        else {
          if (sprite.belt && action.locked !== undefined) sprite.belt.locked = action.locked;
          if (action.velocity || action.point) {
            sprite.origin = action.point ?? spriteAt(sprite, action.tick, blocks, indices, models);
            sprite.updated = action.tick;
            if (action.velocity) sprite.velocity = action.velocity;
          }
          if (action.item) Object.assign(sprite, { item: action.item, meshes: action.meshes, flat: action.flat,
            upright: action.upright, package: action.package });
          for (const field of ['yaw', 'pitch', 'conductor', 'flap']) {
            if (action[field] !== undefined) sprite[field] = action[field];
          }
        }
        break;
      }
      case 'clearBelt':
        for (const [id, sprite] of sprites) {
          if (sprite.belt ? isInSegment(sprite, action.pos) : sprite.group.startsWith('createItemOnBelt') &&
              Math.hypot(...spriteAt(sprite, action.tick, blocks, indices, models).map((x, i) => x - action.pos[i] - .5)) < .8) {
            sprites.delete(id);
          }
        }
        break;
      case 'clearItemEntities':
        for (const [id, sprite] of sprites) {
          if (sprite.group === 'createItemEntity') sprites.delete(id);
        }
        break;
    }
  }
  advance(tick);
  const visible = [];
  for (const [section, layer] of members) {
    for (const [cell, display] of layer) {
      const block = blocks[cell];
      if (display.opacity > 0 && block.model !== null) {
        const travel = (block.travel ?? 0) + block.speed * (tick - (block.speedAt ?? 0));
        const rendered = { ...block, ...display, travel, section, model: models[block.model], dial: clamp(Math.abs(block.speed) / 100) };
        if (actor(block)?.type === 'frogport') rendered.pose = frogPose(block, tick, chainAt);
        if (actor(block)?.type === 'arm') rendered.pose = armAngles(block.data.arm);
        if (actor(block)?.type === 'chain') {
          rendered.boxes = packages.filter(box => box.chain === block).map(({ connection, position, mesh, rigging, hook }) => ({
            mesh, rigging, hook, point: chainPoint(position, connection, block.speed),
            yaw: connection ? chainSpan(connection, block.speed).yaw - 90 : position + (block.speed < 0 ? 180 : 0)
          }));
        }
        visible.push(rendered);
      }
    }
  }
  const displayedSprites = [...sprites.values()].map(sprite => {
    const age = tick - sprite.tick;
    const point = add(spriteAt(sprite, tick, blocks, indices, models), sprite.shift);
    const carrier = sprite.ride && blocks[indices.get(key(sprite.ride))];
    const facing = sprite.gear != null && pointOfInterest
      ? Math.atan2(pointOfInterest[0] - point[0], pointOfInterest[2] - point[2]) * 180 / Math.PI
      : sprite.yaw ?? 0;
    return { ...sprite, ...(sprite.belt ? beltPose(sprite) : {}), point, age, yaw: facing + (carrier?.speed ?? 0) * tick * .3 };
  });
  return { blocks: visible, sections, yaw, texts, effects, outlines, sprites: displayedSprites };
}
