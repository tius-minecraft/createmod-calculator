"""Index Create's registered Ponder components and export inspectable NBT builds."""
from collections import defaultdict
from functools import lru_cache
import json
import re
import shutil

from nbt import load
from sourcepacks import schematic

REGISTRATION = re.compile(r'"([^"]+)"\s*,\s*(\w+)::(\w+)')
COMPONENT = re.compile(r'All(?:Blocks|Items)\.([A-Z_0-9]+)(\.toArray\(\))?')
TITLE = re.compile(r'\.title\(\s*"([^"]+)"\s*,\s*("(?:\\.|[^"\\])*")')
COLORS = "white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black".split()
FAMILIES = {
    "DYED_VALVE_HANDLES": [f"{color}_valve_handle" for color in COLORS],
    "PACKAGE_POSTBOXES": [f"{color}_postbox" for color in COLORS],
    "TABLE_CLOTHS": [f"{color}_table_cloth" for color in COLORS],
}
SOURCE = ("https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/"
          "src/main/java/com/simibubi/create/infrastructure/ponder/")
ALIASES = {
    "sail": "white_sail",
    "smart_observer": "content_observer",
    "threshold_switch": "stockpile_switch",
    "train_controls": "controls",
}
SHARED_KEYS = {
    ("gauges", "speedometer"): "speedometer",
    ("gauges", "stressometer"): "stressometer",
    ("gantry/intro", "introForShaft"): "gantry_shaft",
    ("gantry/intro", "introForPinion"): "gantry_carriage",
}


def component_ids(statement):
    if "TrackMaterial.allBlocks" in statement:
        return ["track"]
    result = []
    for component, family in COMPONENT.findall(statement):
        if family:
            result.extend(FAMILIES[component])
        else:
            result.append(ALIASES.get(component.lower(), component.lower()))
    return result


def categories(root, language, atlas):
    path = root / "src/main/java/com/simibubi/create/infrastructure/ponder/AllCreatePonderTags.java"
    source = re.sub(r"//[^\n]*", "", path.read_text())
    keys = dict(re.findall(r'(\w+)\s*=\s*loc\("([^"]+)"\)', source))
    members = defaultdict(set)
    for name, code in re.findall(r"HELPER\.addToTag\((\w+)\)([^;]+);", source):
        for field, dye in re.findall(r"All(?:Blocks|Items)\.([A-Z_0-9]+)(?:\.get\(DyeColor\.([A-Z_]+)\))?", code):
            prefix = {"PACKAGE_POSTBOXES": "postbox", "TABLE_CLOTHS": "table_cloth", "SEATS": "seat"}.get(field)
            item = f"{dye.lower()}_{prefix}" if prefix and dye else ALIASES.get(field.lower(), field.lower())
            members[name].add(item)
    result = []
    for name, code in re.findall(r"helper\.registerTag\((\w+)\)([^;]+);", source):
        if ".addToIndex()" not in code:
            continue
        identifier = keys[name]
        icon = re.search(r"\.item\((AllBlocks|AllItems|Blocks|Items)\.([A-Z_0-9]+)", code)
        namespace = "create:" if icon[1].startswith("All") else "minecraft:"
        sprite = atlas["items"].get(namespace + ALIASES.get(icon[2].lower(), icon[2].lower()))
        result.append({"id": identifier, "name": language["create.ponder.tag." + identifier], "sprite": sprite,
                       "components": sorted(members[name])})
    return result


def entries(root, language, selected):
    ponder = root / "src/main/java/com/simibubi/create/infrastructure/ponder"
    registry = re.sub(r"/\*[\s\S]*?\*/|//[^\n]*", "", (ponder / "AllCreatePonderScenes.java").read_text())
    sources = {file.stem: file for file in (ponder / "scenes").rglob("*.java")}
    entries, components = {}, defaultdict(list)
    first_method = {}
    for statement in re.findall(r"\bHELPER\s*\.[^;]+;", registry):
        parts = re.split(r"\.addStoryBoard\(", statement)
        components_for_statement = component_ids(parts[0])
        for registration in parts[1:]:
            path, owner, method = REGISTRATION.search(registration).groups()
            if selected is not None and path not in selected:
                continue
            first_method.setdefault(path, (owner, method))
            identifier = path if first_method[path] == (owner, method) else f"{path}@{method}"
            for name in components_for_statement or component_ids(registration.split('"', 1)[0]):
                if identifier not in components[name]:
                    components[name].append(identifier)
            if identifier in entries:
                continue

            source_file = sources[owner]
            source = source_file.read_text()
            offset = re.search(r"\bvoid\s+" + method + r"\s*\(", source).start()
            # A few wrappers delegate to a common method with their title supplied as a parameter.
            limit = re.search(r"\n\s*(?:public|private|protected)\s+static\s+void\s+", source[offset + 1:])
            body = source[offset:offset + 1 + limit.start()] if limit else source[offset:]
            title_data = TITLE.search(body)
            language_key, fallback = title_data.groups() if title_data else ("", '""')
            language_key = SHARED_KEYS.get((path, method), language_key or path.replace("/", "_"))
            translation = "create.ponder." + language_key
            title = language.get(translation + ".header") or json.loads(fallback) or path.rsplit("/", 1)[-1].replace("_", " ").capitalize()
            prefix = translation + ".text_"
            # Preserve the localization order rather than alphabetical text_10 before text_2.
            keys = sorted((key for key in language if key.startswith(prefix) and key[len(prefix):].isdigit()),
                          key=lambda key: int(key[len(prefix):]))
            notes = [language[key] for key in keys]
            if not notes:
                notes = [json.loads(token) for token in re.findall(r'\.text\(\s*("(?:\\.|[^"\\])*")', body)]
            entries[identifier] = {"id": identifier, "path": path, "title": title, "notes": notes,
                                   "source": SOURCE + source_file.relative_to(ponder).as_posix() + "#L" + str(source.count("\n", 0, offset) + 1)}
    return entries, components


def matches(when, props):
    if isinstance(when, list):
        return all(matches(rule, props) for rule in when)
    for key, value in when.items():
        if key == "OR":
            if not any(matches(rule, props) for rule in value):
                return False
        elif key == "AND":
            if not all(matches(rule, props) for rule in value):
                return False
        elif str(props.get(key, "false")) not in value.split("|"):
            return False
    return True


def preview_models(assets, name, props):
    state = assets.blockstate(name)
    candidates = []
    variants = state.get("variants", {})
    if variants:
        for key, value in variants.items():
            tests = dict(rule.split("=", 1) for rule in key.split(",") if rule)
            if not any(key in props and props[key] not in val.split("|") for key, val in tests.items()):
                candidates.append((sum(key in props for key in tests), value))
        value = max(candidates, key=lambda entry: entry[0])[1] if candidates else next(iter(variants.values()))
        yield value[0] if isinstance(value, list) else value
    for part in state.get("multipart", []):
        if not part.get("when") or matches(part["when"], props):
            value = part["apply"]
            yield value[0] if isinstance(value, list) else value


def build_preview(path, world, parts, ignore):
    spans = world["size"]
    palettes = [None if block["Name"] in ignore else parts(block["Name"], tuple(sorted(block.get("Properties", {}).items())))
                for block in world["palette"]]
    blocks = []
    omitted = len(world["entities"])
    for block in world["blocks"]:
        model = palettes[block["state"]]
        if model:
            blocks.append([*block["pos"], model])
        elif world["palette"][block["state"]]["Name"] not in ignore:
            omitted += 1
    return {"id": path, "base": [0, 0, max(spans)], "focus": [span / 2 for span in spans],
            "blocks": blocks, "omitted": omitted}


def write(root, base, jar, out, player, assets_class, ignore, language, animated, selected, motion, packs):
    scenes, components = entries(root, language, selected)
    scenes.update((identifier, scene) for identifier, scene in packs['scenes'].items() if not selected or identifier in selected)
    for item, addons in packs['components'].items():
        for scene_id in addons:
            if scene_id in scenes:
                components[item].append(scene_id)
    sprite_file = player.parent / "data/item-icons.json"
    atlas = json.loads(sprite_file.read_text())
    for scene in scenes.values():
        scene["animated"] = scene["id"] in animated or scene["id"] in motion
        if scene["id"] in motion:
            scene["motion"] = motion[scene["id"]]

    icons = []
    assets = assets_class(base, jar, tile=18, columns=32)
    for item, storyboards in components.items():
        key = item if ':' in item else 'create:' + item
        namespace, name = key.split(':', 1)
        title = language.get(f'block.{namespace}.{name}') or language.get(f'item.{namespace}.{name}')
        if namespace == 'create' and atlas["items"].get(key) is None:
            # Dynamic groups may name their item differently from the registration field.
            aliases = [item.replace("_postbox", "_package_postbox"), item.replace("orange_", "")]
            key = next(("create:" + alias for alias in aliases if "create:" + alias in atlas["items"]), key)
        icon = {"id": item, "name": title or name.replace("_", " ").title(), "sprite": atlas["items"].get(key), "scenes": storyboards}
        if icon["sprite"] is None:
            model = assets.renderer.model(f'{namespace}:item/{name}')
            image = assets.renderer.render(f'{namespace}:item/{name}', 54, key) if model else None
            if image is not None:
                path = out / "component-icons" / (item.replace(':', '--').replace('/', '--') + ".png")
                path.parent.mkdir(exist_ok=True, parents=True)
                image.save(path, optimize=True)
                icon["icon"] = "./component-icons/" + path.name
        icons.append(icon)
    icons.sort(key=lambda icon: icon["name"].casefold())
    icon_image = "../data/item-icons.png"
    if out.resolve() != player:
        icon_image = "./item-icons.png"
        shutil.copyfile(sprite_file.with_suffix(".png"), out / "item-icons.png")

    previews = {}
    models = []

    @lru_cache(maxsize=None)
    def parts(name, properties):
        props = dict(properties)
        if name in {"create:shaft", "create:cogwheel", "create:large_cogwheel", "create:speedometer"} and props:
            try:
                model = assets.parts(name, props)
                model["body"].extend(model["spin"])
                if "shaft" in model:
                    model["body"].append(model.pop("shaft"))
                model.update(spin=[], dial=[])
            except (KeyError, ValueError):
                return None
        else:
            meshes = []
            for variant in preview_models(assets, name, props):
                try:
                    meshes.append(assets.model(variant["model"], variant.get("x", 0), variant.get("y", 0)))
                except (KeyError, ValueError):
                    continue
            if not meshes:
                return None
            model = {"body": meshes, "spin": [], "dial": [], "axis": ""}
        models.append({**model, "item": name})
        return len(models)

    structures = {}
    for entry in scenes.values():
        entry.pop('entry', None)
        path = entry["path"]
        if path not in structures:
            structures[path] = load(schematic(base, path))
        world = structures[path]
        identifiers = {state['Name'].removeprefix('create:') for state in world['palette']}
        entry['related'] = sorted(identifiers & components.keys())
        if entry["animated"]:
            continue
        if path not in previews:
            previews[path] = build_preview(path, world, parts, ignore)

    catalog = {"scenes": list(scenes.values()), "components": icons, "categories": categories(root, language, atlas) + packs['categories'],
               "itemSprites": atlas["items"],
               "iconAtlas": {"image": icon_image, "columns": atlas["columns"], "rows": atlas["rows"]}}
    (out / "catalog.json").write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n")
    if previews:
        assets.atlas(out / "preview-textures.png")
    pack = {"scenes": previews, "meshes": assets.meshes, "models": models}
    (out / "previews.json").write_text(json.dumps(pack, separators=(",", ":")) + "\n")
    print(f"Catalog: {len(scenes)} storyboards, {len(icons)} components, "
          f"{sum(s['animated'] for s in scenes.values())} animated and {len(previews)} preview builds")
