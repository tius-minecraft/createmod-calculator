import { add, clamp, scale } from './scene.js?v=5';
import { chainSpan } from './mechanisms.js?v=5';

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const negate = a => scale(a, -1);

export function apply(matrix, [x, y, z]) {
  return [0, 1, 2].map(i => matrix[i] * x + matrix[i + 3] * y + matrix[i + 6] * z);
}
function multiply(a, b) {
  return [0, 3, 6].flatMap(i => apply(a, b.slice(i, i + 3)));
}
const transpose = matrix => [0, 1, 2].flatMap(i => [matrix[i], matrix[i + 3], matrix[i + 6]]);
const stretch = (x, y = x, z = x) => [x, 0, 0, 0, y, 0, 0, 0, z];

function intersectBox(origin, direction) {
  let near = 0, far = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(direction[axis]) < 1e-6) {
      if (Math.abs(origin[axis]) > .5) return Infinity;
      continue;
    }
    const a = (-.5 - origin[axis]) / direction[axis], b = (.5 - origin[axis]) / direction[axis];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return Infinity;
  }
  return near;
}
function rotate(axis, degrees) {
  if (!degrees) return identity;
  const r = degrees * Math.PI / 180;
  const c = Math.cos(r), s = Math.sin(r);
  if (axis === 'x') return [1, 0, 0, 0, c, s, 0, -s, c];
  if (axis === 'y') return [c, 0, -s, 0, 1, 0, s, 0, c];
  return [c, s, 0, -s, c, 0, 0, 0, 1];
}

const vert = `
attribute vec3 position;
attribute vec2 uv;
attribute vec3 normal;
uniform mat3 camera;
uniform mat3 model;
uniform vec3 offset;
uniform vec3 center;
uniform vec2 zoom;
varying UV_PRECISION vec2 tileUv;
varying float light;
varying float facing;

void main() {
  vec3 world = model * position + offset;
  vec3 view = camera * (world - center);
  gl_Position = vec4(view.x * zoom.x, -view.y * zoom.y, -view.z * .035, 1.);
  vec3 direction = normalize(model * normal);
  light = .66 + .34 * max(0., dot(direction, normalize(vec3(-.5, 1., .48))));
  facing = (camera * direction).z;
  tileUv = uv;
}`;

const frag = `
precision mediump float;
uniform sampler2D atlas;
uniform float opacity;
uniform UV_PRECISION vec2 textureSize;
uniform UV_PRECISION vec2 scrollArea;
uniform UV_PRECISION vec2 frameOffset;
uniform float scroll;
uniform float repeats;
uniform float translucent;
varying UV_PRECISION vec2 tileUv;
varying float light;
varying float facing;
void main() {
  UV_PRECISION vec2 pixel = tileUv;
  if (scrollArea.y > 0.) {
    pixel.y = scrollArea.x + mod((pixel.y - scrollArea.x) * repeats + scroll * scrollArea.y, scrollArea.y);
  }
  vec4 color = texture2D(atlas, (pixel + frameOffset) / textureSize);
  if (opacity <= 0. || facing < -.0001 || color.a < (translucent > 0. ? .01 : .1)) discard;
  float brightness = light * mix(.55, 1., clamp(opacity, 0., 1.));
  if (translucent > 0.) {
    gl_FragColor = vec4(color.rgb * brightness, color.a);
    return;
  }
  gl_FragColor = vec4(color.rgb * brightness, 1.);
}`;

function compile(gl, program, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  gl.attachShader(program, shader);
  gl.deleteShader(shader);
}

export class Renderer {
  constructor(canvas, meshes, texture, materials = {}) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
    if (!gl) throw new Error('Ponder needs WebGL.');
    this.canvas = canvas;
    this.gl = gl;
    this.materials = materials;

    const program = gl.createProgram();
    const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision ? 'highp' : 'mediump';
    compile(gl, program, gl.VERTEX_SHADER, vert.replaceAll('UV_PRECISION', precision));
    compile(gl, program, gl.FRAGMENT_SHADER, frag.replaceAll('UV_PRECISION', precision));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.uniform = Object.fromEntries(['camera', 'model', 'offset', 'center', 'zoom', 'textureSize', 'opacity',
      'scrollArea', 'frameOffset', 'scroll', 'repeats', 'translucent']
      .map(name => [name, gl.getUniformLocation(program, name)]));

    let start = 0;
    this.meshes = meshes.map(mesh => {
      const part = { start, count: mesh.length / 8 };
      start += part.count;
      return part;
    });
    const data = new Float32Array(start * 8);
    meshes.forEach((mesh, index) => data.set(mesh, this.meshes[index].start * 8));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    for (const [name, components, offset] of [['position', 3, 0], ['uv', 2, 12], ['normal', 3, 20]]) {
      const attribute = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute, components, gl.FLOAT, false, 32, offset);
    }
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texture);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.NEAREST);
    for (const edge of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, edge, gl.CLAMP_TO_EDGE);
    gl.uniform2f(this.uniform.textureSize, texture.width, texture.height);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
  }

  drawMesh(index, matrix, offset, scroll = 0, repeats = 1) {
    const material = this.materials[index];
    if (material?.translucent) {
      const depth = apply(this.camera, offset)[2];
      this.translucent.push({ index, matrix, offset, scroll, depth, opacity: this.opacity });
      return;
    }
    this.paintMesh(index, matrix, offset, scroll, repeats);
  }

  paintMesh(index, matrix, offset, scroll, repeats = 1) {
    const { gl, uniform } = this;
    const mesh = this.meshes[index];
    if (!mesh) return;
    gl.uniformMatrix3fv(uniform.model, false, matrix);
    gl.uniform3fv(uniform.offset, offset);
    gl.uniform1f(uniform.opacity, this.opacity);
    gl.uniform2fv(uniform.scrollArea, this.materials[index]?.scroll ?? [0, 0]);
    const frames = this.materials[index]?.frames;
    if (frames) {
      const [w, h, columns, total, interval] = frames;
      const frame = Math.floor(this.tick / interval) % total;
      gl.uniform2f(uniform.frameOffset, frame % columns * w, Math.floor(frame / columns) * h);
    } else {
      gl.uniform2f(uniform.frameOffset, 0, 0);
    }
    gl.uniform1f(uniform.scroll, scroll);
    gl.uniform1f(uniform.repeats, repeats);
    gl.drawArrays(gl.TRIANGLES, mesh.start, mesh.count);
  }

  draw(scene, frame, tick, yawOffset) {
    const { gl, canvas, uniform } = this;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixels = [Math.max(1, Math.round(width * dpr)), Math.max(1, Math.round(height * dpr))];
    if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) [canvas.width, canvas.height] = pixels;
    gl.viewport(0, 0, ...pixels);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const [x, z, size] = scene.base;
    this.center = scene.focus ?? [x + size / 2, 1.15 - (scene.config?.offsetY ?? 0), z + size / 2];
    this.yaw = frame.yaw + yawOffset;
    this.camera = multiply(rotate('x', -35), multiply(rotate('y', this.yaw), [1, 0, 0, 0, -1, 0, 0, 0, 1]));
    this.size = [width, height];
    this.scale = Math.min(width * .67 / (size + 1.55), height * .78 / (size * .72 + 1.25)) * (scene.config?.zoom ?? 1);
    gl.uniformMatrix3fv(uniform.camera, false, this.camera);
    gl.uniform3fv(uniform.center, this.center);
    gl.uniform2f(uniform.zoom, 2 * this.scale / Math.max(1, width), 2 * this.scale / Math.max(1, height));
    this.hitboxes = [];
    this.tick = tick;
    this.translucent = [];
    gl.uniform1f(uniform.translucent, 0);

    for (const block of frame.blocks) {
      if (block.opacity <= 0) continue;
      const base = add(block.pos, [.5, .5, .5]);
      const section = frame.sections.get(block.section);
      let matrix = identity, offset = add(base, block.offset);
      if (section) {
        const [rx, ry, rz] = section.rotation;
        matrix = multiply(rotate('x', rx), multiply(rotate('y', ry), rotate('z', rz)));
        offset = add(add(section.origin, section.offset), apply(matrix, add(add(base, block.offset), negate(section.origin))));
        if (section.stabilize) matrix = identity;
      }
      this.opacity = block.opacity;
      if (block.opacity > .5) this.hitboxes.push({ item: block.model.item, matrix, offset });
      for (const mesh of block.model.body) this.drawMesh(mesh, matrix, offset);

      const { axis, cog } = block.model;
      const parity = block.pos.reduce((sum, value, i) => sum + (axis === 'xyz'[i] ? 0 : value), 0);
      const phase = parity % 2 === 0 ? 22.5 : cog ? 11.25 : 0;
      const spin = multiply(matrix, rotate(axis, (block.travel * .3 + phase) % 360));
      for (const mesh of block.model.spin) this.drawMesh(mesh, spin, offset);
      for (const rotor of block.model.rotors ?? []) {
        const input = block.input;
        let sign = 1;
        if (input && block.model.item === 'create:gearbox') {
          const alongInput = input.some((value, i) => value && rotor.direction[i]);
          if (alongInput ? input.some((value, i) => value * rotor.direction[i] < 0)
            : input.reduce((a, b) => a + b) === rotor.direction.reduce((a, b) => a + b)) sign = -1;
        }
        if (input && block.model.powered && !input.every((value, i) => value === rotor.direction[i])) {
          sign = block.model.item === 'create:clutch' ? 0 : -1;
        }
        const phase = block.pos.reduce((sum, value, i) => sum + (rotor.axis === 'xyz'[i] ? 0 : value), 0) % 2 === 0 ? 22.5 : 0;
        this.drawMesh(rotor.mesh, multiply(matrix, rotate(rotor.axis, sign * tick * block.speed * .3 + phase)), offset);
      }
      if (block.model.shaft !== undefined) {
        const shaftPhase = parity % 2 === 0 ? 22.5 : 0;
        const shaft = multiply(matrix, rotate(axis, (tick * block.speed * .3 + shaftPhase) % 360));
        this.drawMesh(block.model.shaft, shaft, offset);
      }

      for (const [mesh, facing] of block.model.dial) {
        const side = rotate('y', -facing);
        const pivot = apply(side, [.5, 5.75 / 16 - .5, 5.75 / 16 - .5]);
        const needle = multiply(matrix, multiply(side, rotate('x', -90 * block.dial)));
        this.drawMesh(mesh, needle, add(offset, apply(matrix, pivot)));
      }
      if (block.model.actor) this.drawActor(block, matrix, offset, tick);
      if (block.fluid?.mesh != null) {
        const { mesh, width, height, dimensions = [width - .18, height, width - .18],
          center = [(width - 1) / 2, (height - 1) / 2 + .07, (width - 1) / 2] } = block.fluid;
        const [x, y, z] = dimensions;
        if (y > 0) {
          const shape = [x, 0, 0, 0, y, 0, 0, 0, z];
          this.drawMesh(mesh, multiply(matrix, shape), add(offset, apply(matrix, center)));
        }
      }
    }
    for (const sprite of frame.sprites ?? []) {
      if (sprite.meshes) this.drawEntity(sprite);
    }
    if (this.translucent.length) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.uniform1f(uniform.translucent, 1);
      for (const draw of this.translucent.sort((a, b) => a.depth - b.depth)) {
        this.opacity = draw.opacity;
        this.paintMesh(draw.index, draw.matrix, draw.offset, draw.scroll);
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
  }

  drawEntity(sprite) {
    const { meshes, point, age, yaw, group } = sprite;
    const turn = rotate('y', yaw);
    this.opacity = sprite.fade ? clamp(age / sprite.fade) : 1;
    if (sprite.item) {
      const onBelt = group.startsWith('createItemOnBelt');
      const upright = onBelt && sprite.upright;
      const laidFlat = onBelt && sprite.flat && !upright;
      const angle = upright ? 180 - this.yaw : onBelt ? sprite.beltAngle ?? (sprite.id * 57) % 360 : age * 2.86;
      const tilt = rotate(sprite.slopeAxis, sprite.beltSlope ?? 0);
      const alignment = upright ? identity : tilt;
      const itemScale = onBelt && sprite.package ? 1.5 : 1;
      const orientation = multiply(alignment, multiply(rotate('y', angle), laidFlat ? rotate('x', 90) : identity));
      const height = onBelt ? sprite.package ? .25 : upright ? 3 / 32 : laidFlat ? -3 / 32 : .04 :
        .1 + Math.sin(age / 10) * .075;
      const lift = (sprite.beltSlope ? 1 / 8 : 0) + height;
      this.drawMesh(meshes[0], multiply(orientation, stretch(itemScale)), add(point, apply(alignment, [0, lift, 0])));
    } else if (group === 'parrot') {
      this.drawMesh(meshes[0], turn, point);
      for (const side of [-1, 1]) {
        const flap = sprite.flap || age < sprite.fade ? Math.sin(age * .6) * 50 : 6;
        const wing = multiply(turn, rotate('z', flap * side));
        const pivot = apply(turn, [side * 1.5 / 16, 7.06 / 16, -2.76 / 16]);
        this.drawMesh(meshes[1], wing, add(point, pivot));
      }
      if (sprite.gear != null) {
        const grip = multiply(turn, multiply(rotate('y', 90), multiply(rotate('x', 90), rotate('z', 90))));
        this.drawMesh(sprite.gear, multiply(grip, stretch(1.5)), add(point, [.15, .85, -.1]));
      }
    } else if (group === 'blaze') {
      this.drawMesh(meshes[0], turn, add(point, [0, 1.6, 0]));
      for (let ring = 0; ring < 3; ring++) {
        for (let rod = 0; rod < 4; rod++) {
          const angle = rod * Math.PI / 2 + age * .10 * (ring % 2 ? -1 : 1) + ring * .5;
          const radius = (9 - ring * 2) / 16;
          this.drawMesh(meshes[1], turn, add(point, [Math.cos(angle) * radius,
            1.42 - ring * .32 + Math.cos(age * .15 + rod) * .05, Math.sin(angle) * radius]));
        }
      }
    } else {
      this.drawMesh(meshes[0], turn, point);
    }
  }

  drawActor(block, matrix, position, tick) {
    const { type, meshes, axis, direction } = block.model.actor;
    const { data, parts } = block;
    const render = (mesh, delta = [0, 0, 0], transform = identity) =>
      this.drawMesh(mesh, multiply(matrix, transform), add(position, apply(matrix, delta)));
    if (type === 'belt') {
      const { scrollScale, scrollSign } = block.model.actor;
      meshes.forEach((mesh, i) => this.drawMesh(mesh, matrix, position,
        (((block.travel * scrollSign / 504 + i * .5) % 1 + 1) % 1) * scrollScale));
    } else if (type === 'chain') {
      for (const connection of data.chainLinks ?? []) {
        const { start, yaw, pitch, length } = chainSpan(connection, block.speed);
        render(meshes[0], undefined, rotate('y', yaw));
        const orientation = multiply(rotate('y', yaw), multiply(rotate('x', 90 - pitch), rotate('y', 45)));
        this.drawMesh(meshes[1], multiply(matrix, multiply(orientation, stretch(1, length, 1))),
          add(position, apply(matrix, start)), -(block.travel / 360 % 1), length);
      }
      for (const box of block.boxes ?? []) {
        const delta = add(box.point, [0, 17 / 16 - box.hook, 0]);
        for (const mesh of [box.mesh, box.rigging]) render(mesh, delta, rotate('y', box.yaw));
      }
    } else if (type === 'frogport' && block.pose) {
      const { yaw, pitch, head, extension, point, size, package: box, depositing } = block.pose;
      const rotation = rotate('y', yaw);
      const hinge = [0, .125, .1875];
      const hinged = (mesh, t) => render(mesh, apply(rotation, add(hinge, negate(apply(t, hinge)))), multiply(rotation, t));
      render(meshes[0], undefined, rotation);
      hinged(meshes[data.Goggles ? 2 : 1], rotate('x', head));
      if (extension > 0) hinged(meshes[3], multiply(rotate('x', pitch), stretch(1, 1, extension * 16 / 7)));
      if (box) {
        render(box.mesh, point, stretch(size));
        if (depositing) render(box.rigging, point, stretch(size));
      }
    } else if (type === 'arm' && block.pose) {
      this.drawArm(block, render);
    } else if (type === 'crafter') {
      if (data.Covered) render(meshes[0]);
      if (data.displayItem) {
        const turn = rotate('y', block.model.actor.angle);
        render(data.displayItem[0], scale(direction, .575), multiply(turn, stretch(data.displayItem[1] ? .8 : 1.6)));
      }
    } else if (type === 'fan') {
      const rpm = Math.sign(block.speed) * Math.min(1280, Math.max(80, 5 * Math.abs(block.speed)));
      render(meshes[0], undefined, rotate(axis, tick * rpm * .3));
    } else if (type === 'packager') {
      const remaining = Math.max(0, (data.animationTicks ?? 0) - (tick - (data.animationStartedAt ?? 0)));
      const inward = data.animationInward;
      const open = remaining > (inward ? 1 : 5) && remaining < 20 - (inward ? 5 : 1);
      const progress = Math.max(-1, Math.min(1, (remaining - (inward ? 0 : 5)) / 7.5 - 1));
      const slide = scale(direction, -((1 - progress ** 2) ** 2));
      render(meshes[open ? 1 : 0], scale(direction, -.49999));
      render(meshes[2], slide);
      const box = inward ? remaining > 10 && data.previouslyUnwrapped : remaining < 10 && data.heldBox;
      if (box !== false && box != null) render(box, add(slide, [0, .125, 0]));
    } else if (type === 'rotateBearing') {
      render(meshes[0], undefined, rotate(axis, parts.rotateBearing ?? 0));
    } else if (type === 'moveDeployer') {
      const delta = scale(direction, parts.moveDeployer ?? 0);
      for (const mesh of meshes) render(mesh, delta);
    } else if (type === 'movePulley') {
      const distance = Math.max(0, (parts.movePulley ?? 0) + (data.Offset ?? 0));
      for (let i = 0; i < Math.min(distance, 50); i++) render(meshes[0], [0, -i, 0]);
      render(meshes[1], [0, -distance, 0]);
    } else if (type === 'spout') {
      const age = tick - (data.updatedAt ?? -1000);
      const progress = data.ProcessingTicks > 0 ? clamp(Math.min(age, data.ProcessingTicks - age) / 6) : 0;
      meshes.forEach((mesh, i) => render(mesh, [0, -progress * i / 7, 0]));
    } else if (type === 'press' || type === 'mixer') {
      const age = tick - (data.updatedAt ?? -1000) + (data.RunningTicks ?? 0);
      const down = data.Running ? clamp((20 - Math.abs(20 - age)) / 10) : 0;
      for (const [i, mesh] of meshes.entries()) {
        const spin = type === 'mixer' && i === 1 ? rotate('y', tick * block.speed * .3) : identity;
        render(mesh, [0, -down * .75, 0], spin);
      }
    } else if (type === 'steam') {
      const angle = tick * block.speed * .3 * Math.PI / 180;
      const travel = scale(direction, Math.sin(angle) * .2);
      meshes.forEach((mesh, i) => render(mesh, i < 2 ? travel : undefined));
    } else if (type === 'harvester') {
      const heading = rotate('y', block.model.actor.angle);
      const pivot = apply(heading, [0, -.125, .0625]);
      const blade = multiply(heading, multiply(rotate('x', -tick * block.speed / 20), transpose(heading)));
      render(meshes[0], add(pivot, negate(apply(blade, pivot))), blade);
    } else {
      for (const mesh of meshes) render(mesh);
    }
  }

  drawArm(block, render) {
    const { meshes, ceiling } = block.model.actor;
    const [yaw, lower, upper, pitch] = block.pose;
    let transform = ceiling ? rotate('x', 180) : identity;
    let point = [0, 0, 0];
    const joint = (delta, axis, angle) => {
      point = add(point, apply(transform, delta));
      transform = multiply(transform, rotate(axis, angle));
    };
    joint([0, .25, 0], 'y', yaw);
    render(meshes[0], point, transform);
    joint([0, .125, 0], 'x', lower);
    render(meshes[1], point, transform);
    joint([0, 0, -14 / 16], 'x', upper - 180);
    render(meshes[2], point, transform);
    joint([0, 0, -15 / 16], 'x', pitch - 45);
    const goggles = block.data.Goggles;
    render(meshes[goggles ? 4 : 3], point, ceiling && goggles ? multiply(transform, rotate('z', 180)) : transform);
    const held = block.data.arm?.held;
    const grip = held ? held[1] ? 5 / 64 : 3 / 16 : 1 / 16;
    for (const [mesh, signedGap] of [[meshes[5], grip], [meshes[6], -grip]]) {
      render(mesh, add(point, apply(transform, [0, signedGap, -6 / 16])), transform);
    }
    if (held) {
      const orientation = multiply(transform, rotate('x', 90));
      const offset = add(point, apply(orientation, [0, held[1] ? -10 / 16 : -9 / 16, 0]));
      render(held[0], offset, multiply(orientation, stretch(held[1] ? .85 : 1.75)));
    }
  }

  project(point) {
    const [x, y] = apply(this.camera, add(point, negate(this.center)));
    return [this.size[0] / 2 + this.scale * x, this.size[1] / 2 + this.scale * y];
  }

  pick(x, y) {
    if (!this.hitboxes) return undefined;
    const [width, height] = this.size;
    const inverseCamera = transpose(this.camera);
    const point = [(x - width / 2) / this.scale, (y - height / 2) / this.scale, 80];
    const origin = add(this.center, apply(inverseCamera, point));
    const ray = apply(inverseCamera, [0, 0, -1]);
    let nearest = Infinity, item;
    for (const box of this.hitboxes) {
      const inverse = transpose(box.matrix);
      const distance = intersectBox(apply(inverse, add(origin, negate(box.offset))), apply(inverse, ray));
      if (distance < nearest) {
        nearest = distance;
        item = box.item;
      }
    }
    return item;
  }
}
