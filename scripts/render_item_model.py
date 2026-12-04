"""Render Minecraft item-model JSON with an orthographic camera and nearest UV sampling."""

from functools import lru_cache
from io import BytesIO
import json
import math

import numpy as np
from PIL import Image, ImageOps


FRONT = np.array([-.45, .8, .45])
FRONT /= np.linalg.norm(FRONT)
DEFAULT_ROTATION = (30, 225, 0)
UV_SQUARE = np.array([[0, 0], [1, 0], [1, 1], [0, 1]])


def resource(path):
    return tuple(path.split(":", 1)) if ":" in path else ("minecraft", path)


def rotation(axis, angle):
    radians = math.radians(angle)
    c, s = math.cos(radians), math.sin(radians)
    if axis == "x":
        return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
    if axis == "y":
        return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def box_faces(start, end):
    x, y, z = start
    X, Y, Z = end
    return {
        "south": ([(x, Y, Z), (X, Y, Z), (X, y, Z), (x, y, Z)], (x, 16-Y, X, 16-y)),
        "north": ([(X, Y, z), (x, Y, z), (x, y, z), (X, y, z)], (16-X, 16-Y, 16-x, 16-y)),
        "east": ([(X, Y, Z), (X, Y, z), (X, y, z), (X, y, Z)], (16-Z, 16-Y, 16-z, 16-y)),
        "west": ([(x, Y, z), (x, Y, Z), (x, y, Z), (x, y, z)], (z, 16-Y, Z, 16-y)),
        "up": ([(x, Y, z), (X, Y, z), (X, Y, Z), (x, Y, Z)], (x, z, X, Z)),
        "down": ([(x, y, Z), (X, y, Z), (X, y, z), (x, y, z)], (x, 16-Z, X, 16-z)),
    }


def tint_for(item):
    if item.endswith("_leaves") or item in {"minecraft:vine", "minecraft:lily_pad"}:
        colors = {"spruce": (97, 153, 97), "birch": (128, 167, 85), "mangrove": (141, 177, 39)}
        return next((rgb for key, rgb in colors.items() if key in item), (88, 156, 63))
    if item in {"minecraft:grass_block", "minecraft:short_grass", "minecraft:fern", "minecraft:tall_grass", "minecraft:large_fern"}:
        return (124, 189, 107)
    return (255, 255, 255)


class ItemRenderer:
    def __init__(self, read):
        self.read = read

    @lru_cache(maxsize=None)
    def model(self, name):
        namespace, path = resource(name)
        raw = self.read(f"assets/{namespace}/models/{path}.json")
        if raw is None:
            return {}
        data = json.loads(raw)
        parent = self.model(data["parent"]) if "parent" in data else {}
        return {**parent, **data,
                "textures": {**parent.get("textures", {}), **data.get("textures", {})},
                "display": {**parent.get("display", {}), **data.get("display", {})}}

    @lru_cache(maxsize=None)
    def texture(self, name):
        namespace, path = resource(name)
        location = f"assets/{namespace}/textures/{path}.png"
        raw = self.read(location)
        if raw is None:
            return None
        with Image.open(BytesIO(raw)) as image:
            sprite = image.convert("RGBA")
        metadata = self.read(location + ".mcmeta")
        if metadata:
            animation = json.loads(metadata).get("animation")
            if animation is not None:
                base = min(sprite.size)
                width = animation.get("width", base)
                height = animation.get("height", width)
                frames = animation.get("frames", [0])
                first = frames[0] if frames else 0
                index = first if isinstance(first, int) else first["index"]
                columns = sprite.width // width
                x, y = index % columns * width, index // columns * height
                sprite = sprite.crop((x, y, x + width, y + height))
        return sprite

    @staticmethod
    def resolve(name, textures):
        seen = set()
        while name and name.startswith("#"):
            if name in seen:
                return None
            seen.add(name)
            name = textures.get(name[1:])
        return name

    def render(self, name, size, item):
        model = self.model(name)
        if model.get("elements") or model.get("loader", "").endswith(":obj"):
            gui = model.get("display", {}).get("gui", {})
            image = self.render_geometry(self.model_surfaces(model), size, item, gui)
            if image is not None:
                return image

        textures = model.get("textures", {})
        layers = [self.texture(ref) for index in range(5)
                  if (ref := self.resolve(f"#layer{index}", textures)) is not None]
        sprites = [layer for layer in layers if layer is not None]
        if not sprites:
            return None
        width = max(sprite.width for sprite in sprites)
        height = max(sprite.height for sprite in sprites)
        result = Image.new("RGBA", (width, height))
        for sprite in sprites:
            result.alpha_composite(sprite.resize(result.size, Image.Resampling.NEAREST))
        return self.fit(result, size, sprite=True)

    @staticmethod
    def fit(image, size, sprite=False):
        bounds = image.getbbox()
        if bounds is None:
            return None
        if not sprite:
            image = image.crop(bounds)
        padding = max(1, size // 25)
        method = Image.Resampling.NEAREST if sprite else Image.Resampling.LANCZOS
        image = ImageOps.contain(image, (size - padding * 2,) * 2, method=method)
        result = Image.new("RGBA", (size, size))
        result.paste(image, ((size - image.width) // 2, (size - image.height) // 2))
        return result

    def element_surfaces(self, model, with_face=False):
        for element in model["elements"]:
            box = box_faces(element["from"], element["to"])
            transform = element.get("rotation")
            for side, face in element.get("faces", {}).items():
                corners, default_uv = box[side]
                points = np.array(corners, dtype=float)
                if transform and transform["angle"]:
                    axis, angle = transform["axis"], transform["angle"]
                    origin = np.array(transform["origin"])
                    points = (points - origin) @ rotation(axis, angle).T
                    if transform.get("rescale"):
                        points *= [1 if letter == axis else 1 / math.cos(math.radians(angle)) for letter in "xyz"]
                    points += origin
                u, v, U, V = face.get("uv", default_uv)
                uv = UV_SQUARE * [U-u, V-v] + [u, v]
                uv = np.roll(uv, face.get("rotation", 0) // 90, axis=0)
                surface = (points, uv, face.get("texture"), element.get("shade", True), face.get("tintindex", -1) >= 0, False)
                yield (*surface, side, face.get('cullface')) if with_face else surface

    @lru_cache(maxsize=None)
    def materials(self, location):
        source = self.read(location)
        result = {}
        material = None
        for line in source.decode().splitlines() if source else ():
            fields = line.split()
            if not fields:
                continue
            tag, *values = fields
            if tag == "newmtl":
                material = values[0]
            elif tag == "map_Kd":
                result[material] = values[-1]
        return result

    def obj_surfaces(self, model):
        namespace, name = resource(model["model"])
        location = f"assets/{namespace}/{name}"
        source = self.read(location)
        if source is None:
            return
        vertices, uv = [], []
        materials = {}
        texture = None
        for line in source.decode().splitlines():
            fields = line.split()
            if not fields or fields[0].startswith("#"):
                continue
            tag, *values = fields
            if tag == "mtllib":
                materials = self.materials(location.rsplit("/", 1)[0] + "/" + values[0])
            elif tag == "usemtl":
                texture = materials.get(values[0])
            elif tag == "v":
                vertices.append(np.array([float(dimension) for dimension in values[:3]]) * 16)
            elif tag == "vt":
                u, v = map(float, values[:2])
                uv.append([16 * u, 16 * (1 - v if model.get("flip_v") else v)])
            elif tag == "f" and texture is not None:
                indices = [value.split("/") for value in values]
                if not all(len(pair) >= 2 and pair[1] for pair in indices):
                    continue
                def lookup(table, value):
                    index = int(value)
                    return table[index - 1 if index > 0 else index]
                points = np.array([lookup(vertices, pair[0]) for pair in indices])
                coordinates = np.array([lookup(uv, pair[1]) for pair in indices])
                for i in range(1, len(points) - 1):
                    yield points[[0, i, i+1]], coordinates[[0, i, i+1]], texture, True, False, True

    def model_surfaces(self, model):
        surfaces = self.obj_surfaces(model) if model.get("loader", "").endswith(":obj") else self.element_surfaces(model)
        for points, uv, name, shade, tinted, triangle in surfaces:
            yield points, uv, self.resolve(name, model["textures"]), shade, tinted, triangle

    def render_geometry(self, surfaces, size, item, gui=None):
        gui = gui or {}
        angles = gui.get("rotation", DEFAULT_ROTATION)
        camera = rotation("x", angles[0]) @ rotation("y", angles[1]) @ rotation("z", angles[2])
        scale = np.array(gui.get("scale", (1, 1, 1)))
        faces = []
        for points, uv, name, shade, tinted, triangle in surfaces:
            points = (points * scale) @ camera.T
            a, b = points[1] - points[0], points[-1] - points[0]
            normal = np.cross(a, b) if triangle else np.cross(b, a)
            if normal[2] <= 1e-8:
                continue
            if name is None or (image := self.texture(name)) is None:
                continue
            normal /= np.linalg.norm(normal)
            brightness = .64 + .36 * max(0, float(normal @ FRONT)) if shade else 1
            color = np.asarray(tint_for(item) if tinted else (255, 255, 255)) * (brightness / 255)
            points[:, 1] *= -1
            faces.append((points, uv, image, color))

        if not faces:
            return None
        coordinates = np.concatenate([points[:, :2] for points, *_ in faces])
        origin, limit = coordinates.min(axis=0), coordinates.max(axis=0)
        resolution = size * 2
        zoom = (resolution - 4) / max(limit - origin)
        offset = (resolution - (limit - origin) * zoom) / 2
        canvas = np.zeros((resolution, resolution, 4), dtype=np.uint8)
        depth = np.full((resolution, resolution), -np.inf)
        for points, uv, image, color in faces:
            pixels = (points[:, :2] - origin) * zoom + offset
            self.rasterize(canvas, depth, pixels, points[:, 2], uv, image, color)
        return self.fit(Image.fromarray(canvas), size)

    @staticmethod
    def rasterize(canvas, depth, points, z, uv, texture, color):
        low = np.maximum(0, np.floor(points.min(axis=0)).astype(int))
        high = np.minimum(canvas.shape[0] - 1, np.ceil(points.max(axis=0)).astype(int))
        left, top = low
        right, bottom = high
        if left > right or top > bottom:
            return
        y, x = np.mgrid[top:bottom + 1, left:right + 1] + .5
        a, b = points[1] - points[0], points[-1] - points[0]
        determinant = a[0] * b[1] - a[1] * b[0]
        if abs(determinant) < 1e-8:
            return
        x, y = x - points[0, 0], y - points[0, 1]
        s = (b[1] * x - b[0] * y) / determinant
        t = (-a[1] * x + a[0] * y) / determinant
        distance = z[0] + s * (z[1] - z[0]) + t * (z[-1] - z[0])
        layer = depth[top:bottom + 1, left:right + 1]
        inside = (s >= 0) & (t >= 0) & (distance >= layer)
        inside &= s + t <= 1 if len(points) == 3 else (s <= 1) & (t <= 1)
        if not inside.any():
            return
        tx = uv[0] + s[..., None] * (uv[1] - uv[0]) + t[..., None] * (uv[-1] - uv[0])
        u = np.clip(np.floor(tx[..., 0] * texture.width / 16).astype(int), 0, texture.width - 1)
        v = np.clip(np.floor(tx[..., 1] * texture.height / 16).astype(int), 0, texture.height - 1)
        sampled = np.asarray(texture)[v, u]
        present = inside & (sampled[..., 3] > 0)
        colors = canvas[top:bottom + 1, left:right + 1]
        colors[present, :3] = np.round(sampled[present, :3] * color).astype(np.uint8)
        colors[present, 3] = sampled[present, 3]
        layer[present] = distance[present]
