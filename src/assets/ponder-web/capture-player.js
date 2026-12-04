import { clamp } from './scene.js?v=6';

const stride = 28;
const quadLimit = 65532;
const index = name => WebGLRenderingContext[name];

function readRecording(buffer, scene, materials) {
  const view = new DataView(buffer);
  let offset = 0;
  const uint = () => {
    const value = view.getUint32(offset);
    offset += 4;
    return value;
  };
  const float = () => {
    const value = view.getFloat32(offset);
    offset += 4;
    return value;
  };
  if (uint() !== 0x50434150) throw new Error('Unsupported Ponder recording.');
  const version = uint();
  if (version !== 1 && version !== 2) throw new Error('Unsupported Ponder recording.');
  const meshCount = uint();
  const frameCount = uint();
  if (meshCount !== scene.meshCount || frameCount !== scene.duration + 1) throw new Error('Incomplete Ponder recording.');
  const positionScale = version === 2 ? uint() : 1;
  const references = new Uint32Array(meshCount);
  let bytes = 0;
  const meshes = Array.from({ length: meshCount }, (_, id) => {
    const material = uint();
    const count = version === 2 ? uint() : uint() / stride;
    const reference = version === 2 ? uint() : 0xffffffff;
    const length = count * (version === 2 ? 22 : stride);
    if (!materials[material] || !Number.isInteger(count) || !count || length > buffer.byteLength - offset ||
        (reference !== 0xffffffff && reference >= id)) {
      throw new Error('Invalid geometry in Ponder recording.');
    }
    if (reference !== 0xffffffff) references[reference]++;
    const mesh = { material, length, source: offset, offset: bytes, count, reference };
    bytes += count * stride;
    offset += length;
    return mesh;
  });
  const frames = Array.from({ length: frameCount }, () => {
    const pitch = float();
    const yaw = float();
    const count = uint();
    if (!Number.isFinite(pitch) || !Number.isFinite(yaw) || count > (buffer.byteLength - offset) / 4) {
      throw new Error('Invalid frame in Ponder recording.');
    }
    const draws = Array.from({ length: count }, uint);
    if (draws.some(id => id >= meshes.length)) throw new Error('Missing mesh in Ponder recording.');
    return { pitch, yaw, draws };
  });
  if (offset !== buffer.byteLength) throw new Error('Unexpected data in Ponder recording.');
  const vertices = new Uint8Array(bytes);
  const gpu = new DataView(vertices.buffer);
  const previous = new Map();
  for (const [id, mesh] of meshes.entries()) {
    const payload = new Uint8Array(buffer, mesh.source, mesh.length);
    if (version === 1) {
      vertices.set(payload, mesh.offset);
      continue;
    }
    const packed = new Uint8Array(mesh.length);
    const base = previous.get(mesh.reference);
    if (mesh.reference !== 0xffffffff && base?.length !== packed.length) throw new Error('Invalid mesh reference.');
    for (let channel = 0; channel < 22; channel++) {
      for (let vertex = 0; vertex < mesh.count; vertex++) {
        const position = vertex * 22 + channel;
        packed[position] = payload[channel * mesh.count + vertex] + (base?.[position] ?? 0);
      }
    }
    if (references[id]) previous.set(id, packed);
    if (base && --references[mesh.reference] === 0) previous.delete(mesh.reference);
    const attributes = new DataView(packed.buffer);
    for (let vertex = 0; vertex < mesh.count; vertex++) {
      const input = vertex * 22, output = mesh.offset + vertex * stride;
      for (let axis = 0; axis < 3; axis++) {
        gpu.setFloat32(output + axis * 4, attributes.getInt16(input + axis * 2, true) / positionScale, true);
      }
      gpu.setFloat32(output + 12, attributes.getInt32(input + 6, true) / 65536, true);
      gpu.setFloat32(output + 16, attributes.getInt32(input + 10, true) / 65536, true);
      vertices.set(packed.subarray(input + 14, input + 22), output + 20);
    }
  }
  return { vertices, meshes, frames };
}

let catalogRequest;
export function loadCaptureCatalog() {
  catalogRequest ??= fetch('./capture/index.json?v=6')
    .then(response => response.ok ? response.json() : null)
    .then(data => {
      if (!data) return null;
      if (data.version !== 1) throw new Error('Unsupported Ponder capture index.');
      return { ...data, scenes: new Map(Object.entries(data.scenes)) };
    }).catch(error => { catalogRequest = undefined; throw error; });
  return catalogRequest;
}

export function captureChunkAt(scene, tick) {
  return scene.chunks?.find(chunk => tick <= chunk.end) ?? scene;
}

const textures = new Map();

function loadImage(name) {
  if (!textures.has(name)) {
    const image = new Image();
    textures.set(name, new Promise((resolve, reject) => {
      image.onload = () => resolve(image);
      image.onerror = () => { textures.delete(name); reject(new Error('A Ponder recording texture failed to load.')); };
      image.src = './capture/textures/' + name + '?v=6';
    }));
  }
  return textures.get(name);
}

export async function loadCapture(catalog, scene, signal) {
  const response = await fetch('./capture/' + scene.file + '?v=6', { signal });
  if (!response.ok) throw new Error('Ponder recording could not be loaded.');
  let buffer = await response.arrayBuffer();
  if (new DataView(buffer).getUint16(0) === 0x1f8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open compressed Ponder recordings.');
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    buffer = await new Response(stream).arrayBuffer();
  }
  const recording = readRecording(buffer, scene, catalog.materials);
  const materialIds = new Set(recording.meshes.map(mesh => mesh.material));
  const names = new Set([...materialIds].map(id => catalog.materials[id].texture).filter(Boolean));
  const images = new Map(await Promise.all([...names].map(async name => [name, await loadImage(name)])));
  return { ...recording, images };
}

const radians = Math.PI / 180;
function camera(pitch, yaw) {
  const a = pitch * radians, b = yaw * radians;
  const [cx, sx, cy, sy] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
  return [cy, sy * sx, -sy * cx, 0, -cx, -sx, sy, -cy * sx, cy * cx];
}

function transform(matrix, x, y, z) {
  return [x * matrix[0] + y * matrix[3] + z * matrix[6], x * matrix[1] + y * matrix[4] + z * matrix[7]];
}

const vertexShader = `
attribute vec3 position;
attribute vec2 uv;
attribute vec4 rgba;
attribute vec4 normalLight;
uniform mat3 camera;
uniform vec3 center;
uniform vec2 zoom;
varying UV_PRECISION vec2 texCoord;
varying vec4 color;
void main() {
  vec3 view = camera * (position - center);
  gl_Position = vec4(view.x * zoom.x, -view.y * zoom.y, -view.z / 100., 1.);
  float light = .65 + .35 * clamp(normalLight.w, 0., 1.);
  color = vec4(rgba.rgb * light, rgba.a);
  texCoord = uv;
}`;

const fragmentShader = `
precision mediump float;
uniform sampler2D sprite;
uniform float repeatUv;
uniform float translucent;
varying UV_PRECISION vec2 texCoord;
varying vec4 color;
void main() {
  vec2 uv = repeatUv > 0. ? fract(texCoord) : texCoord;
  vec4 pixel = texture2D(sprite, uv) * color;
  if (pixel.a < (translucent > 0. ? .004 : .1)) discard;
  gl_FragColor = pixel;
}`;

function compile(gl, program, kind, source, precision) {
  const shader = gl.createShader(kind);
  gl.shaderSource(shader, source.replaceAll('UV_PRECISION', precision));
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  gl.attachShader(program, shader);
  gl.deleteShader(shader);
}

export class CaptureRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
    if (!gl) throw new Error('Ponder needs WebGL.');
    this.gl = gl;
    this.materialTextures = new Map();
    const program = gl.createProgram();
    const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT).precision ? 'highp' : 'mediump';
    compile(gl, program, gl.VERTEX_SHADER, vertexShader, precision);
    compile(gl, program, gl.FRAGMENT_SHADER, fragmentShader, precision);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.uniform = Object.fromEntries(['camera', 'center', 'zoom', 'repeatUv', 'translucent']
      .map(name => [name, gl.getUniformLocation(program, name)]));
    this.attributes = [['position', 3, gl.FLOAT, false, 0], ['uv', 2, gl.FLOAT, false, 12],
      ['rgba', 4, gl.UNSIGNED_BYTE, true, 20], ['normalLight', 4, gl.BYTE, true, 24]]
      .map(([name, ...fields]) => [gl.getAttribLocation(program, name), ...fields]);
    for (const [attribute] of this.attributes) gl.enableVertexAttribArray(attribute);

    this.buffer = gl.createBuffer();
    this.quads = gl.createBuffer();
    const indices = new Uint16Array(quadLimit / 4 * 6);
    for (let vertex = 0, i = 0; vertex < quadLimit; vertex += 4, i += 6) {
      indices.set([vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3], i);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.quads);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.clearColor(0, 0, 0, 0);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.frontFace(gl.CCW);
    this.white = this.uploadTexture(null);
  }

  uploadTexture(image) {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  load(recording, materials) {
    this.materials = materials;
    this.meshes = recording.meshes;
    this.frames = recording.frames;
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, recording.vertices, gl.STATIC_DRAW);
    for (const [name, image] of recording.images) {
      if (!this.materialTextures.has(name)) this.materialTextures.set(name, this.uploadTexture(image));
    }
  }

  draw(scene, frame, tick, yawOffset) {
    const { gl, canvas, uniform } = this;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const pixels = [Math.max(1, Math.round(width * dpr)), Math.max(1, Math.round(height * dpr))];
    if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) [canvas.width, canvas.height] = pixels;
    gl.viewport(0, 0, ...pixels);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const [x, z, size] = scene.base;
    const sample = this.frames[clamp(Math.floor(tick), 0, this.frames.length - 1)];
    this.matrix = camera(sample.pitch, sample.yaw + yawOffset);
    this.center = [x + size / 2, 1 - scene.offsetY, z + size / 2];
    this.size = [width, height];
    this.scale = Math.min(width * .67 / (size + 1.55), height * .78 / (size * .72 + 1.25)) * scene.zoom;
    gl.uniformMatrix3fv(uniform.camera, false, this.matrix);
    gl.uniform3fv(uniform.center, this.center);
    gl.uniform2f(uniform.zoom, 2 * this.scale / Math.max(1, width), 2 * this.scale / Math.max(1, height));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);

    const blended = [];
    for (const id of sample.draws) {
      const mesh = this.meshes[id];
      const material = this.materials[mesh.material];
      if (material.translucent) blended.push(mesh);
      else this.drawMesh(mesh, material);
    }
    for (const mesh of blended) this.drawMesh(mesh, this.materials[mesh.material]);
  }

  drawMesh(mesh, material) {
    const { gl, uniform } = this;
    const { mode, texture, repeat, cull, depthTest, depthWrite, translucent } = material;
    gl.bindTexture(gl.TEXTURE_2D, this.materialTextures.get(texture) ?? this.white);
    gl.uniform1f(uniform.repeatUv, repeat ? 1 : 0);
    gl.uniform1f(uniform.translucent, translucent ? 1 : 0);
    (cull ? gl.enable : gl.disable).call(gl, gl.CULL_FACE);
    (depthTest ? gl.enable : gl.disable).call(gl, gl.DEPTH_TEST);
    (translucent ? gl.enable : gl.disable).call(gl, gl.BLEND);
    gl.depthMask(depthWrite && !translucent);
    const primitive = mode === 'QUADS' ? gl.TRIANGLES :
      mode === 'DEBUG_LINES' ? gl.LINES : mode === 'DEBUG_LINE_STRIP' ? gl.LINE_STRIP : index(mode);
    if (primitive === undefined) return;

    const step = mode === 'QUADS' ? quadLimit : mesh.count;
    for (let vertex = 0; vertex < mesh.count; vertex += step) {
      const count = Math.min(step, mesh.count - vertex);
      for (const [attribute, components, type, normalized, offset] of this.attributes) {
        gl.vertexAttribPointer(attribute, components, type, normalized, stride, mesh.offset + vertex * stride + offset);
      }
      if (mode === 'QUADS') gl.drawElements(primitive, Math.floor(count / 4) * 6, gl.UNSIGNED_SHORT, 0);
      else gl.drawArrays(primitive, 0, count);
    }
  }

  project(point) {
    const [x, y] = transform(this.matrix, ...point.map((value, axis) => value - this.center[axis]));
    return [this.size[0] / 2 + x * this.scale, this.size[1] / 2 + y * this.scale];
  }
}
