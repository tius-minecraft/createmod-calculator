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
from math import ceil

import numpy as np
from PIL import Image

from nbt import load
import catalog
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from render_item_model import ItemRenderer, resource, rotation  # noqa: E402

HERE = Path(__file__).resolve().parent
PLAYER = HERE.parents[1] / "src/assets/ponder-web"
SCENES = ("shaft/relay", "shaft/encasing", "cog/small", "cog/large", "cog/speedup", "cog/encasing")
TILE = 66
COLUMNS = 8
IGNORE = {"minecraft:air", "minecraft:structure_void", "minecraft:cave_air"}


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
    def __init__(self, base, jar, tile=TILE, columns=COLUMNS):
        self.base = base
        self.jar = jar
        self.renderer = ItemRenderer(self.read)
        self.meshes = []
        self.textures = {}
        self.tile = tile
        self.columns = columns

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

    def surfaces(self, model):
        if model.get("children"):
            for child in model["children"].values():
                parent = self.renderer.model(child["parent"]) if "parent" in child else {}
                textures = {**model.get("textures", {}), **parent.get("textures", {}), **child.get("textures", {})}
                yield from self.surfaces({**parent, **child, "textures": textures})
        elif model.get("elements") or model.get("loader", "").endswith(":obj"):
            yield from self.renderer.model_surfaces(model)

    @lru_cache(maxsize=None)
    def model(self, name, x=0, y=0, recenter=False):
        model = self.renderer.model(name)
        matrix = rotation("y", -y) @ rotation("x", -x)
        vertices = []
        for points, uv, texture, shaded, _, triangle in self.surfaces(model):
            image = self.renderer.texture(texture) if texture else None
            if image is None:
                raise ValueError(f"Missing texture for {name}: {texture}")
            tile = self.textures.setdefault(texture, len(self.textures))
            xyz = points / 16 - ([1, 5.75 / 16, 5.75 / 16] if recenter else .5)
            xyz = xyz @ matrix.T
            a, b = xyz[1] - xyz[0], xyz[-1] - xyz[0]
            normal = np.cross(a, b) if triangle else np.cross(b, a)
            length = np.linalg.norm(normal)
            if not length:
                continue
            normal /= length
            uvs = np.clip(uv, 0, 16) / 16 * (self.tile - 3) + 1.5
            uvs += [tile % self.columns * self.tile, tile // self.columns * self.tile]
            for i in ((0, 1, 2) if triangle else (0, 1, 2, 0, 2, 3)):
                vertices.extend(round(float(n), 5) for n in (*xyz[i], *uvs[i], *normal))
        if not vertices:
            raise ValueError(f"No mesh in {name}")
        self.meshes.append(vertices)
        return len(self.meshes) - 1

    def variant(self, name, properties):
        variants = self.blockstate(name).get("variants", {})
        for key, value in variants.items():
            if not key or all(properties.get(field) == item for field, item in (rule.split("=") for rule in key.split(","))):
                return value[0] if isinstance(value, list) else value
        raise ValueError(f"No blockstate variants for {name} {properties}")

    def parts(self, name, properties):
        variant = self.variant(name, properties)
        body = self.model(variant["model"], variant.get("x", 0), variant.get("y", 0))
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
                    (properties.get("top_shaft"), ((90, 90) if axis == "x" else (90, 0) if axis == "y" else (0, 0))),
                    (properties.get("bottom_shaft"), ((90, 270) if axis == "x" else (270, 0) if axis == "y" else (0, 180))),
                ) if enabled == "true"
            ]
        elif name == "create:speedometer":
            axis = "x" if properties["axis_along_first"] == "true" else "z"
            angles = [-90, 90] if axis == "x" else [0, 180]
            result["axis"] = axis
            result["spin"] = [shaft(axis)]
            result["dial"] = [[self.model("create:block/gauge/dial", recenter=True), y] for y in angles]
            result["body"].extend(self.model("create:block/gauge/speedometer/head", 0, y) for y in angles)
        return result

    def atlas(self, path):
        tile_size, columns = self.tile, self.columns
        atlas = Image.new("RGBA", (columns * tile_size, max(1, ceil(len(self.textures) / columns)) * tile_size))
        for texture, tile in self.textures.items():
            image = self.renderer.texture(texture).resize((tile_size - 2, tile_size - 2), Image.Resampling.NEAREST)
            atlas.paste(image, (tile % columns * tile_size + 1, tile // columns * tile_size + 1))
        atlas.save(path, optimize=True)


def int_vector(value):
    return [int(x) for x in value.split(",")]


def vector(value):
    return [float(x) for x in value.split(",")]


def decode(value):
    return b64decode(value).decode()


def export_scenes(log, worlds, assets, translations):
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
                                             "model": assets.parts(name, props), "resetSpeed": name != previous})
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
    args = parser.parse_args()
    roots = [args.create_checkout / "src" / kind / "resources" for kind in ("main", "generated")]
    identifiers = args.scene or SCENES
    worlds = {key: load(roots[0] / "assets/create/ponder" / (key + ".nbt")) for key in identifiers}
    log = record(args.create_checkout, identifiers, list(worlds.values()))
    args.out.mkdir(parents=True, exist_ok=True)
    if args.out.resolve() != PLAYER:
        for name in ("index.html", "viewer.html", "player.js", "scene.js", "renderer.js", "navigation.js"):
            shutil.copyfile(PLAYER / name, args.out / name)
        shutil.copyfile(PLAYER.parent / "fonts/minecraft.otf", args.out / "minecraft.otf")
        style = (PLAYER / "player.css").read_text().replace("../fonts/minecraft.otf", "./minecraft.otf")
        (args.out / "player.css").write_text(style)
    with ZipFile(args.minecraft_client_jar) as jar:
        assets = Assets(roots, jar)
        language = json.loads((roots[1] / "assets/create/lang/en_us.json").read_text())
        scenes = export_scenes(log, worlds, assets, language)
        assets.atlas(args.out / "textures.png")
        if args.out.resolve() == PLAYER:
            icon = assets.renderer.render("create:item/goggles", 96, "create:goggles")
            icon.save(PLAYER.parent / "icons/ponder.png", optimize=True)
        catalog.write(args.create_checkout, roots, jar, args.out, PLAYER, Assets, IGNORE, language,
                      {scene["id"] for scene in scenes}, set(identifiers) if args.scene else None)
    (args.out / "scenes.json").write_text(json.dumps({"format": 1, "scenes": scenes, "meshes": assets.meshes},
                                                    separators=(",", ":"), ensure_ascii=False) + "\n")
    for scene in scenes:
        print(scene["id"], f'{scene["duration"]} ticks;', f'{scene["keyframes"]} keyframes; {len(scene["actions"])} actions')


if __name__ == "__main__":
    main()
