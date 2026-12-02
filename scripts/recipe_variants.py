"""Game-generated recipes that do not appear in the shipped recipe JSON."""

import json
from pathlib import Path

COLORS = "black blue brown cyan gray green light_blue light_gray lime magenta orange pink purple red white yellow".split()


def input_group(amount, *choices):
    return {"choices": list(choices), "amount": amount}


def recipe(recipe_id, machine, inputs, item, amount=1, **extra):
    return {"id": recipe_id, "machine": machine, "inputs": inputs,
            "outputs": [{"item": item, "amount": amount, "chance": 1}], **extra}


def brewing_recipes():
    data = json.loads((Path(__file__).parent / "data/brewing-1.21.1.json").read_text())
    bottles = {"potion": "regular", "splash_potion": "splash", "lingering_potion": "lingering"}

    def fluid(potion, bottle):
        if bottle == "potion" and potion == "water":
            return "fluid:minecraft:water"
        suffix = "" if bottle == "potion" else ";" + bottles[bottle]
        return f"fluid:create:potion[minecraft:{potion}{suffix}]"

    def brew(source, reagent, target, source_bottle, target_bottle):
        variant = f"{bottles[target_bottle]}/{target}_from_{source}_{bottles[source_bottle]}_with_{reagent}"
        return recipe(f"create:brewing/{variant}", "mixer",
                      [input_group(1, f"minecraft:{reagent}"), input_group(1000, fluid(source, source_bottle))],
                      fluid(target, target_bottle), 1000, heat="heated")

    for bottle in bottles:
        for source, reagent, target in data["mixes"]:
            yield brew(source, reagent, target, bottle, bottle)
    for source_bottle, reagent, target_bottle in data["containers"]:
        for potion in data["potions"]:
            yield brew(potion, reagent, potion, source_bottle, target_bottle)
    for bottle, variety in bottles.items():
        for potion in data["potions"]:
            item = f"minecraft:{bottle}[minecraft:{potion}]"
            fluid_id = fluid(potion, bottle)
            inputs = [input_group(1, "minecraft:glass_bottle"), input_group(250, fluid_id)]
            yield recipe(f"create:bottling/{variety}/{potion}", "spout", inputs, item)
            drain = recipe(f"create:emptying/potion/{variety}/{potion}", "drain", [input_group(1, item)], fluid_id, 250)
            drain["outputs"].append({"item": "minecraft:glass_bottle", "amount": 1, "chance": 1})
            yield drain


def dye_recipes(namespace, kind):
    items = [f"{namespace}:{color}_{kind}" for color in COLORS]
    for color, item in zip(COLORS, items):
        options = [variant for variant in items if variant != item]
        yield recipe(f"{namespace}:crafting/{kind}_dyeing/{color}", "manual",
                     [input_group(1, *options), input_group(1, f"#c:dyes/{color}")], item)


def bucket_recipes(fluid, bucket):
    namespace, name = fluid.split(":")
    fluid_id = "fluid:" + fluid
    yield recipe(f"{namespace}:filling/bucket/{name}", "spout",
                 [input_group(1, "minecraft:bucket"), input_group(1000, fluid_id)], bucket)
    drain = recipe(f"{namespace}:emptying/bucket/{name}", "drain", [input_group(1, bucket)], fluid_id, 1000)
    drain["outputs"].append({"item": "minecraft:bucket", "amount": 1, "chance": 1})
    yield drain


def special_recipes(enabled):
    yield from brewing_recipes()
    yield from dye_recipes("create", "toolbox")
    yield recipe("create:crafting/item_copying/clipboard", "manual", [input_group(1, "create:clipboard")],
                 "create:clipboard[written]", tools=[input_group(1, "create:clipboard[written]")],
                 note="Supply a written clipboard as the template. The game returns it with the copied clipboard.")
    for fluid, bucket in (("minecraft:water", "minecraft:water_bucket"), ("minecraft:lava", "minecraft:lava_bucket"),
                          ("minecraft:milk", "minecraft:milk_bucket"), ("create:honey", "create:honey_bucket"),
                          ("create:chocolate", "create:chocolate_bucket")):
        yield from bucket_recipes(fluid, bucket)
    if "createaddition" in enabled:
        for item in ("bioethanol", "seed_oil"):
            yield from bucket_recipes(f"createaddition:{item}", f"createaddition:{item}_bucket")
    if "createdieselgenerators" in enabled:
        fluids = ("crude_oil", "diesel", "gasoline", "biodiesel", "ethanol", "plant_oil")
        for item in (*fluids, *(f"{color}_cement" for color in COLORS)):
            yield from bucket_recipes(f"createdieselgenerators:{item}", f"createdieselgenerators:{item}_bucket")
        yield recipe("createdieselgenerators:pumpjack/crude_oil", "pumpjack", [],
                     "fluid:createdieselgenerators:crude_oil", 1000,
                     note="One standard crank with equal arm lengths delivers 1,000 mB per turn. Requires a valid oil chunk and an open output.")
        for mold in ("bar", "bowl", "chain", "lines"):
            yield recipe(f"createdieselgenerators:mold/{mold}", "manual",
                         [input_group(1, "createdieselgenerators:mold")],
                         f"createdieselgenerators:mold[{mold}]",
                         note="Configure the reusable mold for this shape before placing it in the basin.")
    if "aeronautics" not in enabled:
        return
    yield from dye_recipes("simulated", "portable_engine")
    for item, catalyst in (("levitite", "heat"), ("pearlescent_levitite", "soul heat")):
        yield recipe(f"aeronautics:crystallization/{item}", "crystallization",
                     [input_group(1000, "fluid:aeronautics:levitite_blend")], f"aeronautics:{item}[placed]",
                     note=f"Budget one bucket per placed source block. Start crystallization with {catalyst}. "
                          "The reaction spreads through connected blend. Cast it in place. The solid has no block loot table. "
                          "Cycle time and yield from flowing blocks depend on the layout.")
    yield from bucket_recipes("aeronautics:levitite_blend", "aeronautics:levitite_blend_bucket")
