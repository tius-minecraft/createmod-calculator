"""Export supported Create storyboards and their original block meshes to the web player."""
import argparse
from base64 import b64decode
from functools import lru_cache
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile

import numpy as np

from nbt import load
import catalog
from sourcepacks import load_manifests
from atlas import Atlas
from kinetics import BlockEntities
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from render_item_model import ItemRenderer, box_faces, resource, rotation, tint_for  # noqa: E402

HERE = Path(__file__).resolve().parent
PLAYER = HERE.parents[1] / "src/assets/ponder-web"
SCENES = ("shaft/relay", "shaft/encasing", "cog/small", "cog/large", "cog/speedup", "cog/encasing")
FACE_FRAMES = {side: (np.subtract(points[1], points[0]), np.subtract(points[3], points[0]))
               for side, (points, _) in box_faces((0, 0, 0), (1, 1, 1)).items()}
FACE_NORMALS = {side: np.cross(down, right) for side, (right, down) in FACE_FRAMES.items()}
IGNORE = {"minecraft:air", "minecraft:structure_void", "minecraft:cave_air", "minecraft:barrier",
          "create:crushing_wheel_controller", "create:water_wheel_structure"}


def atlas_uv(uv, rect):
    x, y, w, h = rect
    texel = np.asarray(uv) / 16 * (w, h)
    return np.clip(texel, (0.001, .001), (w - .001, h - .001)) + (x, y)


def method(source, name):
    declaration = re.search(r"public static void " + re.escape(name) + r"\(SceneBuilder[^{}]+\{", source)
    if declaration is None:
        raise ValueError(f"No SceneBuilder method named {name}")
    depth = 1
    tokens = r'"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|//[^\n]*|/\*[\s\S]*?\*/|[{}]'
    for token in re.finditer(tokens, source[declaration.end():]):
        depth += (token[0] == "{") - (token[0] == "}")
        if depth == 0:
            return source[declaration.start():declaration.end() + token.end()]
    raise ValueError(f"Unclosed storyboard method {name}")


def record(root, identifiers, structures):
    ponder = root / "src/main/java/com/simibubi/create/infrastructure/ponder"
    registry = (ponder / "AllCreatePonderScenes.java").read_text()
    methods = {}
    calls = []
    for identifier, structure in zip(identifiers, structures, strict=True):
        entry = re.search(r'"' + re.escape(identifier) + r'"\s*,\s*(\w+)::(\w+)', registry)
        if entry is None:
            raise ValueError(f"No registered storyboard for {identifier}")
        owner, name = entry.groups()
        methods[name] = method((ponder / "scenes" / (owner + ".java")).read_text(), name)
        width, _, depth = structure["size"]
        calls.append(f'run({json.dumps(identifier)}, {width}, {depth}, Recorder::{name});')
    code = (HERE / "Recorder.java").read_text().replace("// INSERT METHODS", "\n\n".join(methods.values()))
    code = code.replace("// INSERT SCENES", "\n".join(calls))
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "Recorder.java"
        path.write_text(code)
        return subprocess.check_output(["java", str(path)], text=True)


class Assets:
    def __init__(self, base, jar):
        self.base = base
        self.jar = jar
        self.renderer = ItemRenderer(self.read)
        self.meshes = []
        self.sprites = Atlas(self.read, self.renderer.texture)
        self.materials = {}

    @lru_cache(maxsize=None)
    def read(self, path):
        for source in self.base:
            file = source / path
            if file.is_file():
                return file.read_bytes()
        try:
            return self.jar.read(path)
        except KeyError:
            return None

    @lru_cache(maxsize=None)
    def blockstate(self, name):
        ns, block = resource(name)
        source = self.read(f"assets/{ns}/blockstates/{block}.json")
        return json.loads(source) if source else {}

    def surfaces(self, model, faces=False):
        if model.get("children"):
            for child in model["children"].values():
                parent = self.renderer.model(child["parent"]) if "parent" in child else {}
                textures = {**model.get("textures", {}), **parent.get("textures", {}), **child.get("textures", {})}
                yield from self.surfaces({**parent, **child, "textures": textures}, faces)
        elif model.get("elements") or model.get("loader", "").endswith(":obj"):
            if not faces:
                yield from self.renderer.model_surfaces(model)
            elif model.get('loader', '').endswith(':obj'):
                for surface in self.renderer.model_surfaces(model):
                    yield (*surface, None, None)
            else:
                for points, uv, texture, shade, tinted, triangle, side, cull in self.renderer.element_surfaces(model, with_face=True):
                    yield points, uv, self.renderer.resolve(texture, model.get('textures', {})), shade, tinted, triangle, side, cull

    def variant_mesh(self, variant, tint=None, connected=()):
        return self.model(variant['model'], variant.get('x', 0), variant.get('y', 0), uvlock=variant.get('uvlock', False),
                          tint=tint, connected=connected)

    @lru_cache(maxsize=None)
    def model(self, name, x=0, y=0, recenter=False, uvlock=False, tint=None, connected=(), z=0, textures=(), scroll=False, origin=None):
        model = self.renderer.model(name)
        matrix = rotation("y", -y) @ rotation("z", -z) @ rotation("x", -x)
        vertices = []
        meshes_sprites = set()
        contexts = dict(connected)
        replacements = dict(textures)
        for points, uv, texture, shaded, tinted, triangle, side, cull in self.surfaces(model, faces=True):
            if side:
                normal = matrix @ FACE_NORMALS[side]
                world_side = max(FACE_NORMALS, key=lambda d: np.dot(normal, FACE_NORMALS[d]))
                if uvlock:
                    old = np.array(FACE_FRAMES[side]) @ matrix.T
                    uv = (uv - 8) @ (old @ np.array(FACE_FRAMES[world_side]).T) + 8
            if cull and contexts.get(world_side) == -1:
                continue
            face_context = contexts.get(world_side, ()) if side else ()
            tile = None
            if face_context != -1:
                for source, target, size, index in face_context:
                    if texture == source and self.renderer.texture(target) is not None:
                        texture, tile = target, (size, index)
                        break
            texture = replacements.get(texture, texture)
            rect = self.sprites.sprite(texture, tint if tinted else None, tile) if texture else None
            if rect is None:
                continue
            meshes_sprites.add(rect)
            xyz = points / 16 - (origin if origin is not None else [1, 5.75 / 16, 5.75 / 16] if recenter else .5)
            xyz = xyz @ matrix.T
            a, b = xyz[1] - xyz[0], xyz[-1] - xyz[0]
            normal = np.cross(a, b) if triangle else np.cross(b, a)
            length = np.linalg.norm(normal)
            if not length:
                continue
            normal /= length
            uvs = atlas_uv(uv * (1, .5) if scroll else uv, rect)
            for i in ((0, 1, 2) if triangle else (0, 1, 2, 0, 2, 3)):
                vertices.extend(round(float(n), 5) for n in (*xyz[i], *uvs[i], *normal))
        if not vertices:
            raise ValueError(f"No mesh in {name}")
        self.meshes.append(vertices)
        if len(meshes_sprites) == 1 and scroll:
            _, o, _, h = next(iter(meshes_sprites))
            self.materials[len(self.meshes) - 1] = {'scroll': [o, h]}
        return len(self.meshes) - 1

    @lru_cache(maxsize=None)
    def chain(self):
        rect = self.sprites.sprite('minecraft:block/chain')
        if rect is None:
            return None
        vertices = []
        radius = 1.5 / 16
        for i, (a, b) in enumerate((((0, -radius), (0, radius)), ((-radius, 0), (radius, 0)))):
            points = [(a[0], 0, a[1]), (b[0], 0, b[1]), (b[0], 1, b[1]), (a[0], 1, a[1])]
            uv = atlas_uv([(3*i, 0), (3*i+3, 0), (3*i+3, 16), (3*i, 16)], rect)
            for sign in (-1, 1):
                normal = (sign, 0, 0) if i == 0 else (0, 0, sign)
                for j in (0, 1, 2, 0, 2, 3):
                    vertices.extend((*points[j], *map(float, uv[j]), *normal))
        self.meshes.append(vertices)
        index = len(self.meshes) - 1
        self.materials[index] = {'scroll': [rect[1], rect[3]], 'repeat': True}
        return index

    def variant(self, name, properties):
        variants = self.blockstate(name).get("variants", {})
        for key, value in variants.items():
            if not key or all(properties.get(field) == item for field, item in (rule.split("=") for rule in key.split(","))):
                return value[0] if isinstance(value, list) else value
        raise ValueError(f"No blockstate variants for {name} {properties}")

    def parts(self, name, properties, tint=None, connected=()):
        variant = self.variant(name, properties)
        body = self.variant_mesh(variant, tint, connected)
        axis = properties.get("axis", "")
        result = {"body": [body], "spin": [], "dial": [], "axis": axis, "cog": name == "create:large_cogwheel", "item": name}

        def shaft(axis):
            return self.model("create:block/shaft", 90 if axis != "y" else 0, 90 if axis == "x" else 0)

        if name == "create:large_cogwheel":
            x, y = variant.get("x", 0), variant.get("y", 0)
            result.update(body=[], spin=[self.model("create:block/large_cogwheel_shaftless", x, y)],
                          shaft=self.model("create:block/cogwheel_shaft", x, y))
        elif name in {"create:shaft", "create:cogwheel"}:
            result.update(body=[], spin=[body])
        elif name.endswith("_encased_shaft"):
            result["spin"] = [shaft(axis)]
        elif "_encased_" in name and name.endswith("cogwheel"):
            x, y = variant.get("x", 0), variant.get("y", 0)
            result["spin"] = [
                self.model("create:block/shaft_half", *angles)
                for enabled, angles in (
                    (properties.get("top_shaft"), {'x': (0, -90), 'y': (90, 0), 'z': (0, 0)}[axis]),
                    (properties.get("bottom_shaft"), {'x': (0, 90), 'y': (-90, 0), 'z': (0, 180)}[axis]),
                ) if enabled == "true"
            ]
        elif name in ("create:speedometer", "create:stressometer"):
            facing = properties.get('facing', 'up')
            first = properties.get('axis_along_first') == 'true'
            direction = 'x' if facing in ('east', 'west') else 'z' if facing in ('north', 'south') else 'y'
            axis = {'x': ('y', 'z'), 'y': ('x', 'z'), 'z': ('x', 'y')}[direction][not first]
            angles = ([-90, 90] if axis == 'x' else [0, 180]) if direction == 'y' else [
                {'west': 0, 'north': 270, 'east': 180, 'south': 90}[facing]]
            result["axis"] = axis
            result["spin"] = [shaft(axis)]
            result["dial"] = [[self.model("create:block/gauge/dial", recenter=True), y] for y in angles]
            result["body"].extend(self.model(f"create:block/gauge/{name.split(':')[1]}/head", 0, y) for y in angles)
        return result

    @lru_cache(maxsize=None)
    def fluid(self, name, level, heights=(), sides=()):
        ns, kind = resource(name)
        location = f'{ns}:block/{kind}_still' if ns == 'minecraft' else f'{ns}:fluid/{kind}_still'
        if heights and max(heights) - min(heights) > .025:
            location = location.replace('_still', '_flow')
        rect = self.sprites.sprite(location, (63, 118, 228) if name == 'minecraft:water' else None, stacked=True)
        if rect is None:
            return None
        height = (8 - level) / 9 if 0 <= level < 8 else 1
        top = [h - .5 for h in heights] if heights else [height - .5] * 4
        points = [(-.5, -.5, -.5), (.5, -.5, -.5), (.5, -.5, .5), (-.5, -.5, .5),
                  (-.5, top[0], -.5), (.5, top[1], -.5), (.5, top[2], .5), (-.5, top[3], .5)]
        faces = [(0, 1, 2, 3), (7, 6, 5, 4), (4, 5, 1, 0), (5, 6, 2, 1), (6, 7, 3, 2), (7, 4, 0, 3)]
        normals = [(0, -1, 0), (0, 1, 0), (0, 0, -1), (1, 0, 0), (0, 0, 1), (-1, 0, 0)]
        frames = self.sprites.animations.get(rect)
        frame_rect = (*rect[:2], *frames[:2]) if frames else rect
        texture = atlas_uv([[0, 0], [16, 0], [16, 16], [0, 16]], frame_rect)
        directions = ('down', 'up', 'north', 'east', 'south', 'west')
        self.meshes.append([p for side, face, normal in zip(directions, faces, normals) if not heights or side in sides
                            for i in (0, 1, 2, 0, 2, 3)
                            for p in (*points[face[i]], *map(float, texture[i]), *normal)])
        self.materials[len(self.meshes) - 1] = {'translucent': name == 'minecraft:water', 'frames': frames}
        return len(self.meshes) - 1

    @lru_cache(maxsize=None)
    def cuboids(self, texture, boxes, y_rotation=0, origin=(8, 8, 8), invert_y=False):
        """Build the six-face UV layout used by vanilla entity and block-entity cuboids."""
        width, height = self.renderer.texture(texture).size
        rect = self.sprites.sprite(texture)
        base_matrix = rotation('y', y_rotation) @ np.diag([1, -1 if invert_y else 1, 1])
        vertices = []
        for corner, size, uv, pivot, angles in boxes:
            x, y, z = corner
            w, h, d = size
            u, v = uv
            points = [(x, y, z), (x+w, y, z), (x+w, y+h, z), (x, y+h, z),
                      (x, y, z+d), (x+w, y, z+d), (x+w, y+h, z+d), (x, y+h, z+d)]
            matrix = rotation('z', angles[2]) @ rotation('y', angles[1]) @ rotation('x', angles[0])
            points = (np.array(points) @ matrix.T + pivot - origin) @ base_matrix.T / 16
            faces = [((5, 4, 0, 1), (u+d, v, u+d+w, v+d), (0, -1, 0)),
                     ((2, 3, 7, 6), (u+d+w, v+d, u+d+2*w, v), (0, 1, 0)),
                     ((0, 4, 7, 3), (u, v+d, u+d, v+d+h), (-1, 0, 0)),
                     ((1, 0, 3, 2), (u+d, v+d, u+d+w, v+d+h), (0, 0, -1)),
                     ((5, 1, 2, 6), (u+d+w, v+d, u+2*d+w, v+d+h), (1, 0, 0)),
                     ((4, 5, 6, 7), (u+2*d+w, v+d, u+2*d+2*w, v+d+h), (0, 0, 1))]
            for indices, (u1, v1, u2, v2), normal in faces:
                tex = np.array([(u2, v1), (u1, v1), (u1, v2), (u2, v2)]) / [width, height]
                tex = atlas_uv(tex * 16, rect)
                transformed = base_matrix @ matrix @ normal
                for i in (0, 1, 2, 0, 2, 3):
                    vertices.extend(round(float(n), 5) for n in (*points[indices[i]], *tex[i], *transformed))
        self.meshes.append(vertices)
        return len(self.meshes) - 1

    @lru_cache(maxsize=None)
    def item(self, name):
        namespace, local = resource(name)
        identifier = f'{namespace}:item/{local}'
        model = self.renderer.model(identifier)
        if model.get('elements') or model.get('children') or model.get('loader', '').endswith(':obj'):
            try:
                mesh = self.model(identifier)
            except ValueError:
                return None
            factor = model.get('display', {}).get('ground', {}).get('scale', (.25, .25, .25))
            contents = self.meshes[mesh]
            self.meshes.append([round(value * factor[i % 8], 5) if i % 8 < 3 else value for i, value in enumerate(contents)])
            return len(self.meshes) - 1, False
        vertices = []

        def quad(points, uv, normal, rect):
            texture_coordinates = atlas_uv(uv, rect)
            for i in (0, 1, 2, 0, 2, 3):
                vertices.extend(round(float(v), 5) for v in (*points[i], *texture_coordinates[i], *normal))

        for layer in sorted(key for key in model.get('textures', {}) if key.startswith('layer')):
            texture = self.renderer.resolve('#' + layer, model['textures'])
            if not texture:
                continue
            rect = self.sprites.sprite(texture, tint_for(name))
            if rect is None:
                continue
            _, _, width, height = rect
            depth = (1 + int(layer[5:]) / 16) / 64
            for normal in (-1, 1):
                face = [(-.25, .25, depth * normal), (.25, .25, depth * normal),
                        (.25, -.25, depth * normal), (-.25, -.25, depth * normal)]
                quad(face, ((0, 0), (16, 0), (16, 16), (0, 16)), (0, 0, normal), rect)
            image = np.asarray(self.renderer.texture(texture))[:height, :width, 3] > 127
            padded = np.pad(image, 1)
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                neighbor = padded[1 + dy:1 + dy + height, 1 + dx:1 + dx + width]
                for y, x in zip(*np.nonzero(image & ~neighbor)):
                    left, right = ((x + max(0, dx), x + max(0, dx)) if dx else (x, x + 1))
                    top, bottom = ((y + max(0, dy), y + max(0, dy)) if dy else (y, y + 1))
                    a = (left / width * .5 - .25, .25 - top / height * .5)
                    b = (right / width * .5 - .25, .25 - bottom / height * .5)
                    uv = ((x + .5) * 16 / width, (y + .5) * 16 / height)
                    quad(((*a, -depth), (*b, -depth), (*b, depth), (*a, depth)), (uv,) * 4, (dx, -dy, 0), rect)
        if not vertices:
            return None
        self.meshes.append(vertices)
        return len(self.meshes) - 1, True

    def atlas(self, path):
        self.sprites.write(path)


def int_vector(value):
    return [int(x) for x in value.split(",")]


def vector(value):
    return [float(x) for x in value.split(",")]


def decode(value):
    return b64decode(value).decode()


def export_scenes(log, worlds, assets, translations, block_entities):
    scenes = []
    for line in log.splitlines():
        op, time, *args = line.split("\t")
        tick = int(time)
        if op == "scene":
            identifier, = args
            world = worlds[identifier]
            if world["entities"]:
                raise ValueError(f"{identifier} requires entity rendering")
            states = [assets.parts(p["Name"], p.get("Properties", {})) if p["Name"] not in IGNORE else None
                      for p in world["palette"]]
            block_states = {tuple(b["pos"]): world["palette"][b["state"]] for b in world["blocks"]
                            if states[b["state"]] is not None}
            blocks = [{"pos": b["pos"], "model": states[b["state"]], "speed": b.get("nbt", {}).get("Speed", 0)}
                      for b in world["blocks"] if states[b["state"]] is not None]
            scene = {"id": identifier, "blocks": blocks, "actions": [], "keyframes": [],
                     "base": [0, 0, 5], "duration": 0}
            scenes.append(scene)
            continue
        if op == "title":
            scene["title"] = translations.get("create.ponder." + args[0] + ".header", decode(args[1]))
        elif op == "base":
            scene["base"] = list(map(int, args))
        elif op == "finish":
            scene["duration"] = tick
        elif op == "end":
            if not scene["duration"]:
                ends = [cue["tick"] + cue["duration"] + 10 for cue in scene["actions"] if cue["op"] == "text"]
                scene["duration"] = max([tick, *ends])
        elif op == "keyframe":
            scene["keyframes"].append(tick)
        else:
            action = {"op": op, "tick": tick}
            if op in ("show", "hide"):
                action.update(region=int_vector(args[0]), direction=vector(args[1]))
            elif op == "section":
                action.update(region=int_vector(args[0]), section=int(args[1]))
                if len(args) == 3:
                    action["direction"] = vector(args[2])
            elif op == "speed":
                action.update(region=int_vector(args[0]), speed=float(args[1]))
            elif op in ("move", "rotate"):
                action.update(section=int(args[0]), delta=vector(args[1]), duration=int(args[2]))
            elif op == "camera":
                action["degrees"] = float(args[0])
            elif op == "effect":
                action.update(effect=args[0], pos=int_vector(args[1]))
            elif op == "control":
                duration, point, direction, item = args
                label = translations.get("item." + item.replace(":", ".")) or translations.get("block." + item.replace(":", "."))
                action.update(duration=int(duration), point=vector(point), item=item, direction=direction,
                              color="BLUE", near=True, text="Right-click with " + (label or item.split(":")[-1].replace("_", " ")))
            elif op == "text":
                duration, point, color, nearby, keyframe, key, content = args
                action.update(duration=int(duration), point=vector(point), color=color, near=nearby == "true",
                              text=translations["create.ponder.shared." + key] if key else decode(content))
                if keyframe == "true":
                    scene["keyframes"].append(tick + 6)
            elif op in ("block", "cycle"):
                bounds = int_vector(args[0])
                if op == "cycle":
                    bounds += bounds
                for pos, state in block_states.items():
                    if not all(min(bounds[i], bounds[i + 3]) <= pos[i] <= max(bounds[i], bounds[i + 3]) for i in range(3)):
                        continue
                    previous = state["Name"]
                    props = state.get("Properties", {}).copy()
                    if op == "cycle":
                        name, property, particles = previous, args[1], "false"
                        props[property] = "false" if props.get(property) == "true" else "true"
                    else:
                        name, fields, particles = args[1:]
                        if name == "unchanged":
                            name = previous
                        else:
                            props = {}
                        props.update(field.split("=", 1) for field in fields.split(",") if field)
                    block_states[pos] = {"Name": name, "Properties": props}
                    scene["actions"].append({"op": "block", "tick": tick, "pos": pos,
                                             "model": assets.parts(name, props),
                                             "resetSpeed": not block_entities.keeps_data(previous, name)})
                    if particles == "true":
                        scene["actions"].append({"op": "effect", "tick": tick, "pos": pos, "effect": "debris"})
                continue
            else:
                raise ValueError(f"Unknown storyboard event {op}")
            scene["actions"].append(action)
    return scenes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("create_checkout", type=Path)
    parser.add_argument("minecraft_client_jar", type=Path)
    parser.add_argument("--out", type=Path, default=PLAYER)
    parser.add_argument("--scene", action="append", help="Registered storyboard path. Repeat to export several scenes.")
    parser.add_argument("--include", type=Path, action="append", default=[], help="Additional Ponder registration manifest.")
    args = parser.parse_args()
    packs = load_manifests(args.include)
    roots = [args.create_checkout / "src" / kind / "resources" for kind in ("main", "generated")] + packs["resources"]
    identifiers = [identifier for identifier in SCENES if not args.scene or identifier in args.scene]
    worlds = {key: load(roots[0] / "assets/create/ponder" / (key + ".nbt")) for key in identifiers}
    log = record(args.create_checkout, identifiers, list(worlds.values())) if identifiers else ''
    args.out.mkdir(parents=True, exist_ok=True)
    if args.out.resolve() != PLAYER:
        for name in ("index.html", "viewer.html", "viewer-v3.html", "viewer-v4.html", "viewer-v5.html", "viewer-v6.html",
                     "player.js", "scene.js", "renderer.js", "navigation.js", "motion.js", "belt.js", "mechanisms.js", "capture-player.js"):
            shutil.copyfile(PLAYER / name, args.out / name)
        shutil.copyfile(PLAYER.parent / "fonts/minecraft.otf", args.out / "minecraft.otf")
        style = (PLAYER / "player.css").read_text().replace("../fonts/minecraft.otf", "./minecraft.otf")
        (args.out / "player.css").write_text(style)
    with ZipFile(args.minecraft_client_jar) as jar:
        assets = Assets(roots, jar)
        language = json.loads((roots[1] / "assets/create/lang/en_us.json").read_text())
        for root in packs['resources']:
            for translation in root.glob('assets/*/lang/en_us.json'):
                language.update(json.loads(translation.read_text()))
        block_entities = BlockEntities(args.create_checkout)
        scenes = export_scenes(log, worlds, assets, language, block_entities)
        assets.atlas(args.out / "textures.png")
        if args.out.resolve() == PLAYER:
            icon = assets.renderer.render("create:item/goggles", 96, "create:goggles")
            icon.save(PLAYER.parent / "icons/ponder.png", optimize=True)
        animated = {scene["id"] for scene in scenes}
        selected = set(args.scene) if args.scene else None
        entries, _ = catalog.entries(args.create_checkout, language, selected)
        entries.update((identifier, scene) for identifier, scene in packs['scenes'].items() if not selected or identifier in selected)
        sources = [entry for scene_id, entry in entries.items() if scene_id not in animated]
        if sources:
            from motion import write
            motion = write(args.create_checkout, roots, args.out, sources, Assets(roots, jar), IGNORE, language, packs, block_entities)
        else:
            motion = {}
        catalog.write(args.create_checkout, roots, jar, args.out, PLAYER, Assets, IGNORE, language,
                      animated, selected, motion, packs)
    (args.out / "scenes.json").write_text(json.dumps({"format": 1, "scenes": scenes, "meshes": assets.meshes},
                                                    separators=(",", ":"), ensure_ascii=False) + "\n")
    for scene in scenes:
        print(scene["id"], f'{scene["duration"]} ticks;', f'{scene["keyframes"]} keyframes; {len(scene["actions"])} actions')


if __name__ == "__main__":
    main()
