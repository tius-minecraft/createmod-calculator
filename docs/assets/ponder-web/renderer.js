import { add, scale } from './scene.js?v=2';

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
uniform vec2 textureSize;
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
varying vec2 tileUv;
varying float light;
varying float facing;
void main() {
  vec4 color = texture2D(atlas, tileUv);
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
  constructor(canvas, meshes, texture) {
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
    this.uniform = Object.fromEntries(['camera', 'model', 'offset', 'center', 'zoom', 'textureSize', 'opacity']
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

  drawMesh(index, matrix, offset) {
    const { gl, uniform } = this;
    const mesh = this.meshes[index];
    gl.uniformMatrix3fv(uniform.model, false, matrix);
    gl.uniform3fv(uniform.offset, offset);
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
    this.center = scene.focus ?? [x + size / 2, 1.15, z + size / 2];
    this.camera = multiply(rotate('x', -35), multiply(rotate('y', frame.yaw + yawOffset), [1, 0, 0, 0, -1, 0, 0, 0, 1]));
    this.size = [width, height];
    this.scale = Math.min(width * .67 / (size + 1.55), height * .78 / (size * .72 + 1.25));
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
