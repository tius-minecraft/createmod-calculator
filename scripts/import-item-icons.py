"""Render calculator icons and the planner atlas from Minecraft-style item models."""

import argparse
from contextlib import ExitStack
from functools import lru_cache
from io import BytesIO
import json
import math
from pathlib import Path
from zipfile import ZipFile

from PIL import Image

from render_item_model import ItemRenderer, resource

TILE = 24
COLUMNS = 48
ICON_SIZE = 96
DATA = Path("src/assets/data")
ICONS = Path("src/assets/icons")
BASE_TABS = {
    "pump": "create:item/mechanical_pump",
    "steam-engine": "create:item/steam_engine",
    "chute": "create:item/chute",
    "smart-chute": "create:item/smart_chute",
}
ADDITION_TABS = {
    "rolling-mill": "createaddition:item/rolling_mill",
    "tesla-coil": "createaddition:item/tesla_coil",
    "alternator": "createaddition:item/alternator",
    "electric-pump": "createaddition:item/electric_pump",
    "modular-accumulator": "createaddition:item/modular_accumulator",
    "electric-motor": "createaddition:item/electric_motor",
}
AERONAUTICS_TABS = {
    "portable-engine": "simulated:item/red_portable_engine",
}
DIESEL_TABS = {
    name: "createdieselgenerators:item/" + name.replace("-", "_")
    for name in ("diesel-engine", "large-diesel-engine", "huge-diesel-engine", "pumpjack-crank",
                 "distillation-controller", "bulk-fermenter", "basin-lid", "oil-barrel", "canister")
}
DIESEL_TABS["diesel-burner"] = "createdieselgenerators:item/burner"
BURNER_STATES = {
    "-passive": "inert",
    "": "idle",
    "-superheated": "super",
}
BURNERS = {
    "create:blaze_burner": "blaze-burner",
    "createaddition:liquid_blaze_burner": "liquid-blaze-burner",
}
BURNER_VIEW = {"rotation": (25, 205, 0)}


def burner_surfaces(renderer, item, head):
    base = "create:block/blaze_burner/"
    liquid = item == "createaddition:liquid_blaze_burner"
    cage = "createaddition:block/liquid_blaze_burner/block" if liquid else base + "block"
    yield from renderer.model_surfaces(renderer.model(cage))
    yield from renderer.model_surfaces(renderer.model(base + "blaze/" + head))

    # Freeze the in-world renderer with no block above and at the midpoint of the bobbing motion.
    if head != "inert":
        prefix = "superheated_" if head == "super" else ""
        for rods, height in (("rods_small", 2), ("rods_large", -3)):
            for points, *surface in renderer.model_surfaces(renderer.model(base + prefix + rods)):
                yield points + (0, height, 0), *surface

    if liquid:
        # The add-on equips its own hat, rotated 180 degrees and centered over the shared head.
        scale, height = (0.75, 10) if head == "inert" else (1, 12)
        hat = renderer.model("createaddition:entity/liquid_hat")
        for points, *surface in renderer.model_surfaces(hat):
            yield points * (-scale, scale, -scale) + (8, height, 8), *surface


def models_in(jar, namespaces):
    for path in jar.namelist():
        parts = path.split("/")
        if len(parts) == 5 and parts[0] == "assets" and parts[1] in namespaces and parts[2:4] == ["models", "item"]:
            if path.endswith(".json"):
                yield f"{parts[1]}:{parts[4][:-5]}"


def recipe_items(materials, path):
    catalog = json.loads(path.read_text())
    if isinstance(catalog, dict):
        materials.update(catalog["items"])
        catalog = catalog["recipes"]
    for recipe in catalog:
        materials.update(result["item"] for result in recipe["outputs"])
        materials.update(choice for group in recipe["inputs"] + recipe.get("tools", []) for choice in group["choices"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("create_checkout", type=Path)
    parser.add_argument("minecraft_client_jar", type=Path)
    parser.add_argument("--createaddition", type=Path, help="Local Crafts & Additions 1.7.2 JAR")
    parser.add_argument("--aeronautics", type=Path, help="Local Create Aeronautics 1.3.3 bundled JAR")
    parser.add_argument("--diesel", type=Path, help="Local Create Diesel Generators 1.3.16 JAR")
    args = parser.parse_args()
    base_sources = [args.create_checkout / "src" / name / "resources" for name in ("main", "generated")]
    materials = {"fluid:minecraft:water", "fluid:minecraft:lava", "fluid:minecraft:milk"}
    for path in sorted(DATA.glob("*.json")):
        if path.name != "item-icons.json":
            recipe_items(materials, path)
    for source in base_sources:
        materials.update("create:" + path.stem for path in (source / "assets/create/models/item").glob("*.json"))

    with ExitStack() as stack:
        vanilla = stack.enter_context(ZipFile(args.minecraft_client_jar))
        archives = {"minecraft": vanilla}
        materials.update(models_in(vanilla, {"minecraft"}))
        for path, namespace in ((args.createaddition, "createaddition"), (args.diesel, "createdieselgenerators")):
            if path:
                addon = stack.enter_context(ZipFile(path))
                archives[namespace] = addon
                materials.update(models_in(addon, {namespace}))
        if args.aeronautics:
            bundle = stack.enter_context(ZipFile(args.aeronautics))
            for path in bundle.namelist():
                if path.startswith("META-INF/jarjar/") and path.endswith(".jar"):
                    module = stack.enter_context(ZipFile(BytesIO(bundle.read(path))))
                    namespaces = {"aeronautics", "simulated", "offroad"}
                    items = list(models_in(module, namespaces))
                    archives.update({item.split(":")[0]: module for item in items})
                    materials.update(items)

        @lru_cache(maxsize=None)
        def read(path):
            namespace = path.split("/")[1]
            if archive := archives.get(namespace):
                try:
                    return archive.read(path)
                except KeyError:
                    pass
            for source in base_sources:
                file = source / path
                if file.is_file():
                    return file.read_bytes()
            return None

        renderer = ItemRenderer(read)
        burners = {item: icon for item, icon in BURNERS.items()
                   if item.startswith("create:") or args.createaddition}
        materials.update(burners)

        def burner(item, head, size):
            return renderer.render_geometry(burner_surfaces(renderer, item, head), size, item, BURNER_VIEW)

        @lru_cache(maxsize=None)
        def sprite(item):
            if item in burners:
                return burner(item, "idle", TILE)
            if item.startswith("fluid:"):
                namespace, name = resource(item.removeprefix("fluid:"))
                bottle = "minecraft:potion" if name == "potion" else f"{namespace}:{name}_bucket"
                return (sprite(bottle) or sprite("minecraft:bucket")) if namespace in archives or namespace in {"create", "aeronautics"} else None
            namespace, name = resource(item)
            model = f"{namespace}:item/{name}"
            image = renderer.render(model, TILE, item)
            if image is not None:
                return image
            for texture in (f"{namespace}:item/{name}", f"{namespace}:block/{name}"):
                if image := renderer.texture(texture):
                    return renderer.fit(image, TILE, sprite=True)
            return None

        entries, sprites, unique = {}, [], {}
        for item in sorted(materials):
            base, _, suffix = item.partition("[")
            if base == "fluid:create:potion" and suffix.endswith((";splash]", ";lingering]")):
                base = "minecraft:" + suffix.split(";")[-1].removesuffix("]") + "_potion"
            if base == "createdieselgenerators:mold" and suffix:
                image = renderer.render(base.replace(":", ":item/") + "/" + suffix[:-1], TILE, item)
            else:
                image = sprite(base)
            if image is not None:
                pixels = image.tobytes()
                if pixels not in unique:
                    unique[pixels] = len(sprites)
                    sprites.append(image)
                entries[item] = unique[pixels]

        tabs = {**BASE_TABS, **(ADDITION_TABS if args.createaddition else {})}
        if args.aeronautics:
            tabs.update(AERONAUTICS_TABS)
        if args.diesel:
            tabs.update(DIESEL_TABS)
        for icon, model in tabs.items():
            image = renderer.render(model, ICON_SIZE, model.replace(":item/", ":"))
            if image is None:
                raise ValueError(f"No rendered icon for {model}")
            image.save(ICONS / (icon + ".png"), optimize=True)
        for item, icon in burners.items():
            for suffix, head in BURNER_STATES.items():
                burner(item, head, ICON_SIZE).save(ICONS / (icon + suffix + ".png"), optimize=True)

    rows = math.ceil(len(sprites) / COLUMNS)
    atlas = Image.new("RGBA", (COLUMNS * TILE, rows * TILE))
    for index, image in enumerate(sprites):
        atlas.paste(image, (index % COLUMNS * TILE, index // COLUMNS * TILE))
    atlas.save(DATA / "item-icons.png", optimize=True)
    (DATA / "item-icons.json").write_text(
        json.dumps({"columns": COLUMNS, "rows": rows, "items": entries}, separators=(",", ":")) + "\n")
    icon_count = len(tabs) + len(burners) * len(BURNER_STATES)
    print(f"Rendered {icon_count} icons and {len(entries)} planner entries ({len(sprites)} unique sprites)")


if __name__ == "__main__":
    main()
