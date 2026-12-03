import { add, clamp, scale } from './scene.js?v=3';

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const negate = a => scale(a, -1);

export function apply(matrix, [x, y, z]) {
  return [0, 1, 2].map(i => matrix[i] * x + matrix[i + 3] * y + matrix[i + 6] * z);
}
function multiply(a, b) {
  return [0, 3, 6].flatMap(i => apply(a, b.slice(i, i + 3)));
}
const transpose = matrix => [0, 1, 2].flatMap(i => [matrix[i], matrix[i + 3], matrix[i + 6]]);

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
uniform mediump vec2 textureSize;
varying vec2 tileUv;
varying float light;
varying float facing;

void main() {
  vec3 world = model * position + offset;
  vec3 view = camera * (world - center);
  gl_Position = vec4(view.x * zoom.x, -view.y * zoom.y, -view.z * .035, 1.);
  vec3 direction = model * normal;
  light = .66 + .34 * max(0., dot(direction, normalize(vec3(-.5, 1., .48))));
  facing = (camera * direction).z;
  tileUv = uv / textureSize;
}`;

const frag = `
precision mediump float;
uniform sampler2D atlas;
uniform float opacity;
uniform vec2 textureSize;
uniform float tileSize;
uniform float scroll;
varying vec2 tileUv;
varying float light;
varying float facing;
void main() {
  vec2 pixel = tileUv * textureSize;
  if (scroll != 0. && tileSize > 3.) {
    float v = mod(pixel.y, tileSize);
    pixel.y += mod(v - 1.5 + scroll * (tileSize - 3.), tileSize - 3.) + 1.5 - v;
  }
  vec4 color = texture2D(atlas, pixel / textureSize);
  if (facing < 0. || color.a < .5) discard;
  float noise = fract(dot(mod(gl_FragCoord.xy, 4.), vec2(.625, .4375)));
  if (opacity <= noise) discard;
  gl_FragColor = vec4(color.rgb * light, 1.);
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
  constructor(canvas, meshes, texture, tileSize = 0) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
    if (!gl) throw new Error('Ponder needs WebGL.');
    this.canvas = canvas;
    this.gl = gl;

    const program = gl.createProgram();
    compile(gl, program, gl.VERTEX_SHADER, vert);
    compile(gl, program, gl.FRAGMENT_SHADER, frag);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.uniform = Object.fromEntries(['camera', 'model', 'offset', 'center', 'zoom', 'textureSize', 'opacity', 'tileSize', 'scroll']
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
    gl.uniform1f(this.uniform.tileSize, tileSize);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
  }

  drawMesh(index, matrix, offset, scroll = 0) {
    const { gl, uniform } = this;
    const mesh = this.meshes[index];
    if (!mesh) return;
    gl.uniformMatrix3fv(uniform.model, false, matrix);
    gl.uniform3fv(uniform.offset, offset);
    gl.uniform1f(uniform.scroll, scroll);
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
    this.camera = multiply(rotate('x', -35), multiply(rotate('y', frame.yaw + yawOffset), [1, 0, 0, 0, -1, 0, 0, 0, 1]));
    this.size = [width, height];
    this.scale = Math.min(width * .67 / (size + 1.55), height * .78 / (size * .72 + 1.25)) * (scene.config?.zoom ?? 1);
    gl.uniformMatrix3fv(uniform.camera, false, this.camera);
    gl.uniform3fv(uniform.center, this.center);
    gl.uniform2f(uniform.zoom, 2 * this.scale / Math.max(1, width), 2 * this.scale / Math.max(1, height));
    this.hitboxes = [];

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
      gl.uniform1f(uniform.opacity, block.opacity);
      if (block.opacity > .5) this.hitboxes.push({ item: block.model.item, matrix, offset });
      for (const mesh of block.model.body) this.drawMesh(mesh, matrix, offset);

      const { axis, cog } = block.model;
      const parity = block.pos.reduce((sum, value, i) => sum + (axis === 'xyz'[i] ? 0 : value), 0);
      const phase = parity % 2 === 0 ? 22.5 : cog ? 11.25 : 0;
      const spin = multiply(matrix, rotate(axis, (tick * block.speed * .3 + phase) % 360));
      for (const mesh of block.model.spin) this.drawMesh(mesh, spin, offset);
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
      if (block.fluid?.mesh != null && block.fluid.height > 0) {
        const { mesh, width, height } = block.fluid;
        const shape = [width - .18, 0, 0, 0, height, 0, 0, 0, width - .18];
        const center = [(width - 1) / 2, (height - 1) / 2 + .07, (width - 1) / 2];
        this.drawMesh(mesh, multiply(matrix, shape), add(offset, apply(matrix, center)));
      }
    }
    for (const sprite of frame.sprites ?? []) {
      if (sprite.meshes) this.drawEntity(sprite);
    }
  }

  drawEntity(sprite) {
    const { meshes, point, age, yaw, group } = sprite;
    const turn = rotate('y', yaw);
    const opacity = sprite.fade ? clamp(age / sprite.fade) : 1;
    this.gl.uniform1f(this.uniform.opacity, opacity);
    if (group === 'parrot') {
      this.drawMesh(meshes[0], turn, point);
      for (const side of [-1, 1]) {
        const flap = sprite.flap || age < sprite.fade ? Math.sin(age * .6) * 50 : 6;
        const wing = multiply(turn, rotate('z', flap * side));
        const pivot = apply(turn, [side * 1.5 / 16, 7.06 / 16, -2.76 / 16]);
        this.drawMesh(meshes[1], wing, add(point, pivot));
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
      meshes.forEach((mesh, i) => this.drawMesh(mesh, matrix, position,
        ((tick * block.speed / 504 + i * .5) % 1) * .5));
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
    } else {
      for (const mesh of meshes) render(mesh);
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
