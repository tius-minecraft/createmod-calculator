import { add, clamp, scale } from './scene.js?v=5';

const radians = Math.PI / 180;
const degrees = radians ** -1;
const zero = [0, 0, 0];
const subtract = (a, b) => add(a, scale(b, -1));
const wrap = a => ((a % 360) + 360) % 360;
const lerp = (a, b, t) => a + (b - a) * t;
const angleLerp = (a, b, t) => a + (wrap(b - a + 180) - 180) * t;
const same = (a, b) => a === b || a != null && b != null && a.every((v, i) => v === b[i]);

function turnX([x, y, z], angle) {
  const sin = Math.sin(angle * radians), cos = Math.cos(angle * radians);
  return [x, y * cos - z * sin, y * sin + z * cos];
}
function turnY([x, y, z], angle) {
  const sin = Math.sin(angle * radians), cos = Math.cos(angle * radians);
  return [x * cos + z * sin, y, z * cos - x * sin];
}

export function chainSpan(connection, speed) {
  const side = speed < 0 ? -1 : 1;
  const tangent = Math.atan2(connection[0], connection[2]) * degrees - 35 * side;
  const arrival = tangent + 180 + 70 * side;
  const start = turnY([0, -.125, 1.25], tangent);
  const end = add(connection, turnY([0, -.125, 1.25], arrival));
  const delta = subtract(end, start);
  const length = Math.hypot(...delta);
  const yaw = Math.atan2(delta[0], delta[2]) * degrees;
  const pitch = Math.atan2(delta[1], Math.hypot(delta[0], delta[2])) * degrees;
  return { start, delta, length, yaw, pitch, arrival };
}

export function chainPoint(position, connection, speed) {
  if (!connection) return turnY([0, -.125, .875], position);
  const span = chainSpan(connection, speed);
  return add(span.start, scale(span.delta, clamp(position / span.length)));
}

function portTarget(port, lookup) {
  const target = port.data.portTarget;
  if (!target) return null;
  const chain = lookup(target.pos);
  return { ...target, chain };
}

export function setMechanismData(block, data, tick, packages) {
  if (data.chainLink) {
    const { offset, connected } = data.chainLink;
    const links = (block.data.chainLinks ?? []).filter(link => !same(link, offset));
    if (connected) links.push(offset);
    block.data.chainLinks = links;
  }
  if (data.chainTransfer) {
    for (const box of packages) {
      if (box.chain === block && !box.connection) {
        box.connection = data.chainTransfer;
        box.position = 0;
      }
    }
  }
  if (data.frogAnimation) {
    block.data.frog = { ...data.frogAnimation, tick };
    block.data.anticipateAt = undefined;
  }
  if (data.armInstruction) {
    const previous = block.data.arm;
    block.data.arm = { ...data.armInstruction, previous: previous?.target, base: armAngles(previous)[0], progress: 0 };
  }
}

function portAccepts(port, box) {
  const filter = port.data.portAddress;
  if (!port.data.receive || !filter) return false;
  const pattern = filter.split('*').map(part => part.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp('^' + pattern + '$').test(box.address ?? '');
}

export function advanceMechanisms(packages, ports, from, to, lookup) {
  if (!packages.length && !ports.some(port => port.data.frog?.deposit && port.data.frog.tick + 10 > from)) return;
  const destinations = ports.map(port => [port, portTarget(port, lookup)]).filter(([, target]) => target?.chain);
  for (let tick = from; tick < to;) {
    const dt = Math.min(1, to - tick);
    tick += dt;
    for (let i = packages.length - 1; i >= 0; i--) {
      const box = packages[i];
      const { chain, connection } = box;
      if (!chain.speed) continue;
      const last = box.position;
      const movement = connection ? Math.abs(chain.speed) / 360 : chain.speed / (Math.PI * 1.5);
      const next = last + dt * movement;
      const distanceTo = position => connection ? position - last : movement > 0 ? wrap(position - last) : wrap(last - position);
      const receiver = destinations.find(([port, target]) => target.chain === chain && same(connection, target.connection) &&
        portAccepts(port, box) && distanceTo(target.position) <= Math.abs(movement) * (dt + 4) && distanceTo(target.position) >= 0);
      if (receiver) {
        const [port, target] = receiver;
        if (distanceTo(target.position) <= Math.abs(dt * movement)) {
          const { mesh, rigging, hook, address } = box;
          port.data.frog = { package: { mesh, rigging, hook }, address, deposit: false, tick };
          packages.splice(i, 1);
          continue;
        }
        port.data.anticipateAt ??= tick;
      }
      box.position = connection ? next : wrap(next);
      if (!connection) continue;
      const span = chainSpan(connection, chain.speed);
      if (box.position < span.length) continue;
      const nextChain = lookup(add(chain.pos, connection));
      if (nextChain) Object.assign(box, { chain: nextChain, connection: null, position: wrap(span.arrival) });
      else packages.splice(i, 1);
    }
    for (const [port, target] of destinations) {
      const frog = port.data.frog;
      if (frog?.deposit && frog.package && tick - dt < frog.tick + 10 && tick >= frog.tick + 10) {
        packages.push({ ...frog.package, chain: target.chain, connection: target.connection,
          position: target.position, address: frog.address });
      }
    }
  }
}

export function frogPose(port, tick, lookup) {
  const target = portTarget(port, lookup);
  const { frog, anticipateAt } = port.data;
  const progress = frog ? (tick - frog.tick) / 10 : 1;
  const active = progress < 1;
  const depositing = active && frog.deposit;
  const center = target ? subtract(target.pos, port.pos) : zero;
  const relative = target?.chain
    ? add(center, chainPoint(target.position, target.connection, target.chain.speed))
    : center;
  const yaw = target ? Math.atan2(relative[0], relative[2]) * degrees + 180 : port.data.PlacedYaw ?? 0;
  const diff = add(relative, [0, depositing ? 0 : -.75, 0]);
  const pitch = target ? Math.atan2(diff[1], Math.hypot(diff[0], diff[2]) + 3 / 16) * degrees : 0;
  const length = target ? Math.max(Math.hypot(...diff), 1) : 0;
  let open = 0, extension = 0, itemDistance = 0, size = 1;
  if (active && depositing) {
    const envelope = Math.max(0, 1 - ((progress - .25) * 4 - 1) ** 4);
    extension = length * Math.max(0, 1 - ((progress * 1.25 - .25) * 4 - 1) ** 4);
    itemDistance = length * Math.max(Math.min(1, (progress - .25) * 3), envelope);
    open = Math.max(0, 1 - (progress * 2.5 - 1) ** 4);
    size = .25 + .75 * progress;
  } else if (active) {
    extension = itemDistance = length * Math.max(0, 1 - progress * 1.25) ** 5;
    open = 1 - clamp(((progress * 1.5) ** 2 - .5) * 2);
    size = Math.max(.5, 1 - progress * 1.25);
  } else if (anticipateAt != null && tick - anticipateAt < 8) {
    open = Math.max(0, 1 - ((tick - anticipateAt) / 3.2 - 1) ** 4);
  }
  const point = add(scale(diff, itemDistance / (Math.hypot(...diff) || 1)), [0, 3 / 16 - (depositing ? .75 : 0), 0]);
  return { yaw, pitch, head: open * (target ? clamp(pitch * 2, 60, 100) : 80), extension, point, size,
    package: active && size >= .45 ? frog.package : null, depositing };
}

const rest = [0, 135, 45, 0];

function armTarget({ point, face }, ceiling) {
  const origin = [0, ceiling ? -6 / 16 : 6 / 16, 0];
  let difference = subtract(add(point, scale(face, -.5)), origin);
  let yaw = Math.atan2(difference[0], difference[2]) * degrees + 180;
  if (ceiling) {
    difference[1] *= -1;
    yaw = 180 - yaw;
  }
  const [x, y, z] = difference;
  const a = 14 / 16, b = 15 / 16;
  const length = clamp(Math.hypot(x, y, z), 1 / 8, a + b);
  const lower = Math.acos(clamp((a * a - b * b + length * length) / (2 * a * length), -1, 1)) * degrees +
    Math.atan2(y, Math.hypot(x, z)) * degrees;
  const upper = Math.acos(clamp((a * a + b * b - length * length) / (2 * a * b), -1, 1)) * degrees;
  const upperEnd = turnX([0, b, 0], upper + 180);
  let head = turnY(turnX(add(upperEnd, [0, a, 0]), lower - 90), yaw);
  if (ceiling) head = turnX(head, 180);
  head = subtract(point, add(head, origin));
  const pitch = -(lower + upper + 135 - Math.atan2(ceiling ? -head[1] : head[1], Math.hypot(head[0], head[2])) * degrees);
  return [yaw, lower, upper, pitch];
}

export function advanceArm(block, ceiling, ticks) {
  const arm = block.data.arm;
  if (!arm) return;
  const points = block.data.armPoints;
  const group = arm.phase === 'move_to_input' ? 'take' : 'deposit';
  const point = arm.phase.startsWith('move_to_') && points?.[group]?.[arm.index];
  arm.target = point ? armTarget(point, ceiling) : [arm.base, ...rest.slice(1)];
  arm.progress = clamp(arm.progress + ticks * Math.min(256, Math.abs(block.speed)) / 1024);
}

export function armAngles(arm) {
  if (!arm?.target) return rest;
  const { progress, target, base } = arm;
  const from = progress < .5 ? arm.previous ?? rest : rest;
  const to = progress < .5 ? rest : target;
  const t = progress === 1 ? 1 : progress % .5 * 2;
  return [angleLerp(base, target[0], progress), lerp(from[1], to[1], t), lerp(from[2], to[2], t), angleLerp(from[3], to[3], t)];
}
