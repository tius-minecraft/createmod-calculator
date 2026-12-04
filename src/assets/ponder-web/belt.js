import { add, clamp, scale } from './scene.js?v=5';

const half = [.5, 15 / 16, .5];
const segmentKey = pos => pos.join(',');
const transportable = model => model?.item === 'create:belt' && !['sideways', 'vertical'].includes(model.slope);
const verticality = slope => slope === 'upward' ? 1 : slope === 'downward' ? -1 : 0;
const surfaceModel = block => ['create:depot', 'create:weighted_ejector'].includes(block?.model?.item);

function trackAt(position, world) {
  const block = world(position);
  if (!transportable(block?.model)) return null;
  const { facing, slope } = block.model;
  const vertical = verticality(slope);
  const step = [facing[0], vertical, facing[2]];
  const compatible = tile => transportable(tile?.model)
    && tile.model.slope === slope && tile.model.facing.every((value, axis) => value === facing[axis]);
  let start = position, index = 0;
  while (world(start)?.model.beltPart !== 'start' && index < 128) {
    const previous = add(start, scale(step, -1));
    const tile = world(previous);
    if (!compatible(tile) || tile.model.beltPart === 'end') break;
    start = previous;
    index++;
  }
  let length = 1;
  while (length < 128 && world(add(start, scale(step, length - 1)))?.model.beltPart !== 'end') {
    const next = world(add(start, scale(step, length)));
    if (!compatible(next) || next.model.beltPart === 'start') break;
    length++;
  }
  return { start, length, facing, vertical, index, id: segmentKey(start) };
}

function segment(track, index) {
  const { start, length, facing, vertical } = track;
  return add(add(start, scale(facing, index)), [0, clamp(index, 0, length - 1) * vertical, 0]);
}

function speed(track, world) {
  const { facing, start } = track;
  return (world(start)?.speed ?? 0) * (facing[0] ? -facing[0] : facing[2]) / 480;
}

function enter(sprite, track, direction, world, transfer = false) {
  const velocity = speed(track, world);
  const heading = scale(track.facing, Math.sign(velocity));
  const aligned = heading.some((value, axis) => value !== 0 && value === direction[axis]);
  const sideways = !aligned && direction[1] === 0;
  const index = track.index;
  const randomAngle = sprite.id * 57 % 360;
  const offset = aligned ? velocity > 0 ? index : index + 1 : index + .5 - Math.sign(velocity) / 16;
  sprite.belt = { track, offset, angle: randomAngle, locked: false,
    side: sideways ? (direction[2] - direction[0]) * .675 : (randomAngle - 180) / 1080 };
  if (transfer && aligned) sprite.belt.side = 0;
}

export function putOnBelt(sprite, world) {
  const track = trackAt(sprite.pos, world);
  if (!track) {
    sprite.velocity = [0, 0, 0];
    return;
  }
  enter(sprite, track, scale(sprite.insertion ?? [0, -1, 0], -1), world);
}

export function beltPose(sprite) {
  const { track, offset, side, angle } = sprite.belt;
  const { start, facing, length, vertical } = track;
  const height = clamp(offset - .5, 0, length - 1) * vertical;
  const point = add(add(start, half), add(scale(facing, offset - .5),
    [facing[2] ? side : 0, height, facing[0] ? -side : 0]));
  return { point, beltAngle: angle,
    beltSlope: offset >= .5 && offset <= length - .5 ? vertical * (facing[0] || -facing[2]) * 45 : 0,
    slopeAxis: facing[0] ? 'z' : 'x' };
}

export function isInSegment(sprite, position) {
  if (!sprite.belt) return false;
  const { track, offset } = sprite.belt;
  return segmentKey(segment(track, clamp(Math.floor(offset), 0, track.length - 1))) === segmentKey(position);
}

// Ponder advances the virtual belt on world ticks. Running each interval against the
// state at that instant also makes seeks and reversals use the same item positions.
export function advanceBelts(sprites, begin, end, world) {
  if (end <= begin || ![...sprites.values()].some(sprite => sprite.belt)) return;
  for (let now = begin; now < end;) {
    const step = Math.min(1, end - now);
    now += step;
    const tracks = new Map();
    for (const sprite of sprites.values()) {
      if (!sprite.belt) continue;
      const { track, offset } = sprite.belt;
      const cell = segment(track, clamp(Math.floor(offset), 0, track.length - 1));
      if (!transportable(world(cell)?.model)) {
        eject(sprite, now, [0, 0, 0]);
        continue;
      }
      if (!tracks.has(track.id)) tracks.set(track.id, []);
      tracks.get(track.id).push(sprite);
    }
    if (!tracks.size) return;
    for (const carried of tracks.values()) {
      const { track } = carried[0].belt;
      const movement = speed(track, world) * step;
      if (!movement) continue;
      const direction = Math.sign(movement), forward = direction > 0;
      const exit = segment(track, forward ? track.length : -1);
      const target = world(exit);
      const next = trackAt(exit, world);
      const inserts = target && (next || surfaceModel(target));
      const margin = inserts ? .25 : target ? .45 : 0;
      const boundary = forward ? track.length - margin : margin;
      carried.sort((a, b) => direction * (b.belt.offset - a.belt.offset));
      let front;
      for (const sprite of carried) {
        const item = sprite.belt;
        let travel = direction * Math.min(Math.abs(movement), Math.max(0, direction * (boundary - item.offset)));
        if (front !== undefined) travel = direction * Math.min(Math.abs(travel), Math.max(0, direction * (front - item.offset) - 1));
        if (!item.locked) {
          item.offset += travel;
          item.side += ((item.angle - 180) / 1080 - item.side) * clamp(Math.abs(travel) * 6);
        }
        const atExit = Math.abs(item.offset - boundary) < .001;
        if (!item.locked && atExit && next && next.id !== track.id) {
          const occupied = [...sprites.values()].some(other => other.belt?.track.id === next.id
            && Math.abs(other.belt.offset - next.index - .5) < .75);
          const heading = scale(track.facing, direction);
          const nextVelocity = speed(next, world);
          const dot = next.facing.reduce((sum, component, axis) => sum + component * heading[axis], 0);
          if (!occupied && nextVelocity && dot * nextVelocity >= 0) {
            enter(sprite, next, heading, world, true);
            continue;
          }
        } else if (!item.locked && atExit && surfaceModel(target) && ![...sprites.values()].some(other =>
          other !== sprite && !other.belt && other.group.startsWith('createItemOnBelt') && segmentKey(other.pos) === segmentKey(exit))) {
          delete sprite.belt;
          sprite.pos = exit;
          sprite.origin = add(exit, half);
          sprite.updated = now;
          sprite.velocity = [0, 0, 0];
          continue;
        } else if (!item.locked && atExit && !target) {
          eject(sprite, now, scale(track.facing, direction * .13));
          continue;
        }
        front = item.offset;
      }
    }
  }
}

function eject(sprite, tick, velocity) {
  sprite.origin = beltPose(sprite).point;
  sprite.updated = tick;
  sprite.velocity = velocity;
  sprite.group = 'createItemEntity';
  delete sprite.belt;
}
