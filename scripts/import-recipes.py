"""Export ingredient, output and timing data for the base Create 6.0.10 planner."""

import argparse
from collections import defaultdict
from itertools import chain
import json
from pathlib import Path
from zipfile import ZipFile
from io import BytesIO

from recipe_variants import special_recipes


MACHINES = {
    "compacting": "compacting", "pressing": "press", "crushing": "crushing",
    "cutting": "saw", "deploying": "deployer", "emptying": "drain", "filling": "spout",
    "haunting": "haunting", "splashing": "splashing", "milling": "millstone",
    "mixing": "mixer", "sandpaper_polishing": "polishing", "item_application": "manual",
    "mechanical_crafting": "crafter", "crafting_shaped": "manual", "crafting_shapeless": "manual",
    "smelting": "furnace", "blasting": "blasting", "smoking": "smoking",
    "campfire_cooking": "campfire", "stonecutting": "stonecutter", "smithing_transform": "smithing",
    "rolling": "rolling", "charging": "charging",
    "distillation": "distillation", "basin_fermenting": "basin_fermenting", "bulk_fermenting": "bulk_fermenting",
    "casting": "casting", "compression_molding": "compacting", "hammering": "manual", "wire_cutting": "manual",
}


def fluid_item(id, components):
    potion = components.get("minecraft:potion_contents", {}).get("potion")
    bottle = components.get("create:potion_fluid_bottle_type", "regular")
    flavor = f";{bottle}" if bottle != "regular" else ""
    suffix = f"[{potion}{flavor}]" if potion else ""
    return "fluid:" + id + suffix


def ingredient_alternatives(value):
    if isinstance(value, list):
        return sorted({option for child in value for option in ingredient_alternatives(child)})
    if isinstance(value, str):
        return [value]
    if value.get("type") == "neoforge:difference":
        return ingredient_alternatives(value["base"]) + [
            "!" + option for option in ingredient_alternatives(value["subtracted"])]
    if "fluid" in value:
        return [fluid_item(value["fluid"], value.get("components", {}))]
    if "fluid_tag" in value:
        return ["fluid:#" + value["fluid_tag"]]
    if "item" in value:
        return [value["item"]]
    if "tag" in value:
        return [("fluid:#" if "amount" in value else "#") + value["tag"]]
    if "fluids" in value:
        fluids = value["fluids"]
        return [fluid_item(entry, value.get("components", {}))
                for entry in ([fluids] if isinstance(fluids, str) else fluids)]
    return []


def outputs(values, weighted=False):
    weights = sum(value.get("chance", 1) for value in values) if weighted else 1
    result = []
    for value in values:
        if not (("id" in value or "fluid" in value) and value.get("chance", 1) > 0):
            continue
        item = value.get("fluid") or value["id"]
        if "amount" in value:
            item = fluid_item(item, value.get("components", {}))
        enchants = value.get("components", {}).get("minecraft:stored_enchantments", {}).get("levels", {})
        if enchants:
            item += "[" + " + ".join(f"{key} {level}" for key, level in enchants.items()) + "]"
        result.append({"item": item, "amount": value.get("amount", value.get("count", 1)),
                       "chance": value.get("chance", 1) / weights})
    return result


def collect_inputs(values, factor=1):
    inputs = defaultdict(float)
    for value in values:
        choices = tuple(ingredient_alternatives(value))
        if not choices:
            return None
        inputs[choices] += (value.get("amount", 1) if isinstance(value, dict) else 1) * factor
    return inputs


def merge_inputs(inputs):
    merged = defaultdict(float)
    for group in inputs:
        if group is None:
            return None
        for key, amount in group.items():
            merged[key] += amount
    return [{"choices": key, "amount": amount} for key, amount in merged.items()]


def conditions_match(data, enabled, tags):
    for condition in data.get("neoforge:conditions", []):
        kind = condition["type"]
        value = condition.get("value", {}) if kind == "neoforge:not" else condition
        if value.get("type") == "neoforge:mod_loaded":
            if (value["modid"] in enabled) == (kind == "neoforge:not"):
                return False
        elif value.get("type") == "neoforge:tag_empty":
            if (not tags.get("#" + value["tag"])) == (kind == "neoforge:not"):
                return False
        else:
            return False
    return True


def normalize(recipe_id, data):
    kind = data["type"].split(":")[-1]
    if kind == "sequenced_assembly":
        loops = data.get("loops", 1)
        sequence = []
        inputs = [collect_inputs([data["ingredient"]])]
        tools = []
        for step in data["sequence"]:
            machine = MACHINES[step["type"].split(":")[-1]]
            ingredients = step["ingredients"][1:]
            if step.get("keep_held_item"):
                tools.extend(merge_inputs([collect_inputs(ingredients)]))
            else:
                inputs.append(collect_inputs(ingredients, loops))
            sequence.append({"machine": machine, "ticks": step.get("processing_time", 0)})
        ingredients = merge_inputs(inputs)
        result = outputs(data["results"], weighted=True)
        return {"id": recipe_id, "inputs": ingredients, "outputs": result, "machine": "sequence",
                "loops": loops, "sequence": sequence, "tools": tools}

    if kind not in MACHINES:
        return None

    path_length = 0
    slots = 1
    if "key" in data:
        pattern = data["pattern"]
        keys = data["key"]
        values = [keys[cell] for row in pattern for cell in row if cell != " "]
        # One conventional routing: all rows turn toward the rightmost column and
        # then the bottom row. Count covered cells as crafters.
        if kind == "mechanical_crafting":
            path_length = len(pattern) + len(pattern[0]) - 1
            slots = len(pattern) * len(pattern[0])
    elif kind == "smithing_transform":
        values = [data[key] for key in ("template", "base", "addition")]
    elif "ingredients" in data:
        values = data["ingredients"]
    else:
        values = [data["ingredient"]]
    tools = []
    if data.get("keep_held_item"):
        tools = merge_inputs([collect_inputs(values[1:])])
        values = values[:1]
    ingredients = merge_inputs([collect_inputs(values)])
    result = outputs(data.get("results") or [data["result"]])
    if not ingredients or not result:
        return None

    recipe = {"id": recipe_id, "inputs": ingredients, "outputs": result, "machine": MACHINES[kind]}
    duration = data.get("processing_time", data.get("processingTime", data.get("cookingtime", 0)))
    if kind == "stonecutting" and recipe_id.startswith("create:"):
        # Create's SawBlockEntity also accepts vanilla stonecutting recipes.
        recipe["machine"] = "saw"
        duration = 50
    if kind == "emptying":
        recipe["outputs"].sort(key=lambda material: not material["item"].startswith("fluid:"))
    if kind == "charging":
        recipe["energy"] = data["energy"]
        recipe["chargeRate"] = data["max_charge_rate"]
        recipe["inputs"].append({"choices": ["energy:fe"], "amount": data["energy"]})
    if "mold" in data:
        mold = data["mold"].split(":")[-1]
        tools.append({"choices": [f"createdieselgenerators:mold[{mold}]"], "amount": 1})
    if kind in ("hammering", "wire_cutting"):
        tool = "hammer" if kind == "hammering" else "wire_cutters"
        tools.append({"choices": [f"createdieselgenerators:{tool}"], "amount": 1})
    if kind == "distillation":
        recipe.update(slots=3, note="Planner sizing uses a 1×1×3 tower and one heater. A wider tower runs one batch per heater at the highest heat state.")
    if kind == "bulk_fermenting":
        recipe["note"] = "Planner sizing uses a single fermenter block. Taller tanks shorten the cycle and wider tanks run more batches."
    if duration:
        recipe["ticks"] = duration
    if path_length:
        recipe.update({"pathLength": path_length, "slots": slots})
    if data.get("heat_requirement") not in (None, "none"):
        recipe["heat"] = data["heat_requirement"]
    if tools:
        recipe["tools"] = tools
    return recipe



def automation_variants(recipes, crafting_types):
    """Match the fan and Basin Press recipe selection in Create 6.0.10."""
    cooking = defaultdict(dict)
    for recipe in recipes.values():
        machine = recipe["machine"]
        if machine not in ("furnace", "blasting", "smoking") or recipe["id"].endswith("_manual_only"):
            continue
        for item in recipe["inputs"][0]["choices"]:
            if not item.startswith("#"):
                cooking[item].setdefault(machine, recipe)

    grouped = defaultdict(list)
    for item, variants in cooking.items():
        smelting = variants.get("furnace") or variants.get("blasting")
        smoking = variants.get("smoking")
        if smoking:
            grouped[("fan_smoking", smoking["id"])].append(item)
        if smelting and (not smoking or smoking["outputs"][0]["item"] != smelting["outputs"][0]["item"]):
            grouped[("fan_blasting", smelting["id"])].append(item)

    for (machine, source_id), choices in sorted(grouped.items()):
        namespace, path = source_id.split(":", 1)
        yield {
            "id": f"create:{machine}/{namespace}/{path}",
            "machine": machine,
            "inputs": [{"choices": sorted(choices), "amount": 1}],
            "outputs": recipes[source_id]["outputs"],
        }

    crushing_inputs = {
        item for recipe in recipes.values() if recipe["machine"] == "crushing"
        for item in recipe["inputs"][0]["choices"]
    }
    for recipe in recipes.values():
        if recipe["machine"] != "millstone":
            continue
        choices = sorted(set(recipe["inputs"][0]["choices"]) - crushing_inputs)
        if choices:
            path = recipe["id"].split("/", 1)[1]
            yield {**recipe, "id": f"create:crushing/fallback/{path}", "machine": "crushing",
                   "inputs": [{**recipe["inputs"][0], "choices": choices}]}

    for recipe in recipes.values():
        recipe_id = recipe["id"]
        if recipe_id.endswith("_manual_only"):
            continue
        if ":item_application/" in recipe_id:
            yield {**recipe, "id": recipe_id + "_using_deployer", "machine": "deployer"}
        if recipe["machine"] == "polishing":
            yield {**recipe, "id": recipe_id + "_using_deployer", "machine": "deployer",
                   "tools": [{"choices": ["create:sand_paper", "create:red_sand_paper"], "amount": 1}]}

    for source_id, kind in crafting_types.items():
        recipe = recipes[source_id]
        ingredients = recipe["inputs"]
        namespace, path = source_id.split(":", 1)
        if kind == "stonecutting" and namespace != "create":
            yield {**recipe, "id": f"create:saw/stonecutting/{namespace}/{path}", "machine": "saw", "ticks": 50}
        elif kind != "stonecutting":
            count = sum(group["amount"] for group in ingredients)
            compress = count in (4, 9) and len(ingredients) == 1
            if compress or (kind == "crafting_shapeless" and count > 1):
                machine = "compacting" if compress else "mixer"
                prefix = "compacting" if compress else "mixing/shapeless"
                yield {**recipe, "id": f"create:{prefix}/{namespace}/{path}", "machine": machine}


def load_create(root):
    for source_set in ("main", "generated"):
        root_data = root / "src" / source_set / "resources" / "data"
        for path in sorted(root_data.rglob("*.json")):
            logical = path.relative_to(root_data).as_posix()
            if "/recipe/" in logical or "/tags/item/" in logical or "/tags/fluid/" in logical:
                yield logical, json.loads(path.read_text())


def jar_data(archive, include_recipes=True):
    for name in sorted(archive.namelist()):
        if not (name.startswith("data/") and name.endswith(".json")):
            continue
        if "/tags/item/" in name or "/tags/fluid/" in name or (include_recipes and "/recipe/" in name):
            yield name.removeprefix("data/"), json.loads(archive.read(name))


def model_items(archive, namespaces):
    for filename in archive.namelist():
        parts = filename.split("/")
        if (len(parts) == 5 and parts[0] == "assets" and parts[1] in namespaces
                and parts[2:4] == ["models", "item"] and filename.endswith(".json")):
            yield f"{parts[1]}:{parts[4][:-5]}"


def load_addon(jar, namespaces, bundled=False):
    resources = []
    items = set()
    with ZipFile(jar) as bundle:
        modules = [name for name in sorted(bundle.namelist())
                   if name.startswith("META-INF/jarjar/") and name.endswith(".jar")] if bundled else []
        if not bundled:
            return list(jar_data(bundle)), sorted(set(model_items(bundle, namespaces)))
        for name in modules:
            with ZipFile(BytesIO(bundle.read(name))) as module:
                resources.extend(jar_data(module))
                items.update(model_items(module, namespaces))
    return resources, sorted(items)


def build_catalog(resources, enabled):
    recipes = {}
    crafting_types = {}
    tags = defaultdict(set)
    unsupported = []

    for logical, data in resources:
        namespace, kind, remainder = logical[:-5].split("/", 2)
        if kind == "tags" and remainder.startswith(("item/", "fluid/")):
            category, tag = remainder.split("/", 1)
            prefix = "fluid:" if category == "fluid" else ""
            key = f"{prefix}#{namespace}:{tag}"
            if data.get("replace"):
                tags[key].clear()
            for entry in data["values"]:
                item = entry if isinstance(entry, str) else entry["id"]
                if item.removeprefix("#").split(":")[0] in enabled | {"c"}:
                    tags[key].add(prefix + item)

    for logical, data in resources:
        namespace, kind, remainder = logical[:-5].split("/", 2)
        if kind == "recipe":
            if namespace not in enabled or not conditions_match(data, enabled, tags):
                continue
            recipe_id = f"{namespace}:{remainder}"
            if data["type"] == "createaddition:liquid_burning":
                continue  # These supply heat rather than an inventory output.
            recipe = normalize(recipe_id, data)
            if not recipe:
                if namespace != "minecraft" and data["type"] not in (
                    "create:toolbox_dyeing", "create:item_copying", "simulated:portable_engine_dyeing"
                ):
                    unsupported.append((recipe_id, data["type"]))
                continue
            recipes[recipe_id] = recipe
            name = data["type"].split(":")[-1]
            if (name in ("crafting_shaped", "crafting_shapeless", "stonecutting")
                    and not recipe_id.endswith("_manual_only")
                    and all(" " not in row for row in data.get("pattern", []))):
                crafting_types[recipe_id] = name

    for entry in special_recipes(enabled):
        recipes[entry["id"]] = entry
    tags["fluid:#c:milk"].add("fluid:minecraft:milk")
    tags["#minecraft:convertable_to_mud"].update(
        f"minecraft:{item}" for item in ("dirt", "coarse_dirt", "rooted_dirt")
    )

    def resolve(option, ancestors=frozenset()):
        if option in ancestors:
            return set()
        if option in tags:
            return set().union(*(resolve(child, ancestors | {option}) for child in tags[option]))
        if option.startswith("fluid:") and option.split(":")[-1].startswith("flowing_"):
            return {option.replace(":flowing_", ":")}
        return {option}

    def expand(group):
        choices = set().union(*(resolve(option) for option in group["choices"] if not option.startswith("!")))
        excluded = set().union(*(resolve(option[1:]) for option in group["choices"] if option.startswith("!")))
        choices.difference_update(excluded)
        concrete = {choice for choice in choices if "#" not in choice}
        group["choices"] = sorted(concrete or choices)

    for recipe in recipes.values():
        for group in recipe["inputs"] + recipe.get("tools", []):
            expand(group)

    for variant in automation_variants(dict(recipes), crafting_types):
        recipes[variant["id"]] = variant
    if unsupported:
        raise ValueError(f"Unmapped mod recipes: {unsupported}")
    return recipes


def write_json(path, records, items=None):
    rows = "[\n" + ",\n".join(json.dumps(recipe, separators=(",", ":")) for recipe in records) + "\n]"
    if items is not None:
        rows = '{"items":' + json.dumps(items, separators=(",", ":")) + ',"recipes":' + rows + "}"
    path.write_text(rows + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("create_checkout", type=Path)
    parser.add_argument("minecraft_data_jar", type=Path)
    parser.add_argument("neoforge_jar", type=Path)
    parser.add_argument("--aeronautics", type=Path, help="Aeronautics bundled NeoForge JAR")
    parser.add_argument("--createaddition", type=Path, help="Create Crafts & Additions NeoForge JAR")
    parser.add_argument("--diesel", type=Path, help="Create Diesel Generators NeoForge JAR")
    args = parser.parse_args()
    with ZipFile(args.minecraft_data_jar) as vanilla, ZipFile(args.neoforge_jar) as forge:
        resources = list(chain(jar_data(vanilla), jar_data(forge, False), load_create(args.create_checkout)))
    mods = {"minecraft", "neoforge", "create"}
    recipes = build_catalog(resources, mods)
    output = Path("src/assets/data/create-6.0.10.json")
    write_json(output, recipes.values())
    addons = (
        (args.aeronautics, {"aeronautics", "simulated", "offroad", "sable"}, "aeronautics-1.3.3", True),
        (args.createaddition, {"createaddition"}, "createaddition-1.7.2", False),
        (args.diesel, {"createdieselgenerators"}, "createdieselgenerators-1.3.16", False),
    )
    imported = {}
    for jar, namespaces, filename, bundled in addons:
        if not jar:
            continue
        addon_resources, addon_items = load_addon(jar, namespaces, bundled)
        combined = build_catalog(resources + addon_resources, mods | namespaces)
        overlay = {key: entry for key, entry in combined.items() if recipes.get(key) != entry}
        imported[filename] = (addon_resources, namespaces, overlay)
        addon_output = output.with_name(filename + ".json")
        write_json(addon_output, overlay.values(), addon_items)
        print(f"Wrote {len(overlay)} addon recipes and {len(addon_items)} addon items to {addon_output}")
    for pair, name in (
        (("aeronautics-1.3.3", "createaddition-1.7.2"), "addon-compatibility"),
        (("createaddition-1.7.2", "createdieselgenerators-1.3.16"), "diesel-createaddition-compatibility"),
    ):
        if all(key in imported for key in pair):
            (first, first_mods, first_overlay), (second, second_mods, second_overlay) = map(imported.get, pair)
            combined = build_catalog(resources + first + second, mods | first_mods | second_mods)
            standalone = recipes | first_overlay | second_overlay
            write_json(output.with_name(name + ".json"),
                       [entry for key, entry in combined.items() if standalone.get(key) != entry])
    durations = {}
    for kind in ("cutting", "milling", "crushing"):
        prefix = f"create:{kind}/"
        entries = sorted(
            (recipe_id.removeprefix(prefix).replace("_", " ").replace("/", " / "), recipe.get("ticks", 0))
            for recipe_id, recipe in recipes.items() if recipe_id.startswith(prefix) and "/fallback/" not in recipe_id
        )
        durations[kind] = entries
    duration_source = Path("src/app/create/recipe-durations.ts")
    lines = ["// Generated by scripts/import-recipes.py."]
    for kind, entries in durations.items():
        lines.append(f"export const {kind}Durations: [string, number][] = [")
        lines.extend(f"  {json.dumps(entry)}," for entry in entries)
        lines.extend(["];", ""])
    duration_source.write_text("\n".join(lines))
    print(f"Wrote {len(recipes)} recipes to {output}")


if __name__ == "__main__":
    main()
