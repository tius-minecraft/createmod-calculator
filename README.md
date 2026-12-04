# Create Calculator & Factory Planner

An Angular fork of [erykczy/createmod-calculator](https://github.com/erykczy/createmod-calculator) for **Create 6.0.10 on Minecraft 1.21.1 (NeoForge)**.

## Run locally

```sh
npm ci
npm start
```

Open [http://localhost:4200](http://localhost:4200). Build with `npm run build`. Run the unit tests with `npm test -- --watch=false --browsers=ChromeHeadless`.

The production build is in `dist/createmod-calculator/browser`. Serve `index.html` for application routes. The GitHub Pages copy uses `/createmod-calculator/` as its base URL and includes the same entry point as `404.html` so direct navigation works. For a different repo name, pass its path using `npm run build -- --base-href /repo-name/`.

## Plan a factory

1. Add one or more products and set the desired output per minute. Fluids use mB/min.
2. Configure machine RPM, belt RPM and the input stack size for batch machines.
3. Choose the recipe directly from any stage card. The selector groups alternatives by machine. You can also set an external supply, pick a tagged ingredient, or set the installed machine count.
4. Check supplies, byproducts, stress, and the stages that limit target capacity. Download the plan as CSV. The browser saves the plan configuration locally.

The planner works with expected yields for random outputs. It aggregates common recipe inputs and sizes parallel equipment from the required operations per minute. It reports byproducts separately so they can be reused in the build. **Cards** shows incoming materials and their rates. Switch to **Graph** to follow material connections from sources to targets. Select a node to see its inputs or change its recipe. The operation count for manual crafting is listed without a machine estimate. A cyclic recipe edge is treated as an external input.

The recipe catalog covers base Create and regular Minecraft crafting, cooking, and stonecutting recipes. The planner prefers the Encased Fan when Create supports bulk blasting or smoking. Mechanical Press with Basin is available for compacting regular stacks such as nine iron nuggets. Iron from gravel demonstrates a route with gravel washing and pressing, including the 12.5% nugget drop. The base catalog includes active Create recipe files and vanilla recipes supported by the planner. It also reconstructs game-generated recipes from the source rules, including mixer conversions of shapeless crafting, saw stonecutting, deployer application and polishing, and potion brewing with a heated Basin. Potion fluids account for regular, splash and lingering variants. A mixer batch uses 1,000 mB and bottling consumes 250 mB. The catalog models clipboard copying with a reusable written template. Recipes from unsupported mods and arbitrary item data such as custom potion effects remain outside the catalog.

## Farms and block generators

Open **Farms** to browse crops, trees and the four base block generators. Enabling Create Aeronautics adds the Calcite generator. Each source includes equipment icons, production rates and an interactive Ponder with playback, seeking and camera rotation. The caption identifies the crop or example in the recording.

The planner automatically adds these sources for their main products when a target or recipe needs them. Use the stage recipe selector to choose an external supply or another producer. Farm output estimates are per mature harvest after replanting reserves. Tree plans include planting items for the Deployer. Set your farm's interval, yield and installed plots in **Farms**. The planner uses those values and leaves farm contraption blocks and power to the build layout. [Mechanical Harvester](https://github.com/Creators-of-Create/Create/wiki/Mechanical-Harvester) · [Mechanical Saw](https://github.com/Creators-of-Create/Create/wiki/Mechanical-Saw).

Water and lava default to a **Hose Pulley · bottomless supply** stage. Create's default requires a connected body of at least 10,000 fluid blocks. For placeable honey and chocolate, select the bottomless option if the server configuration or datapack allows that fluid. The plan shows the flow demand in mB/min. Size pumps to match that demand. [Create fluid configuration](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/infrastructure/config/CFluids.java) · [Default bottomless fluid tag](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/generated/resources/data/create/tags/fluid/bottomless/allow.json).

The **Power generators** group has a calculator for each power source. The planner's generator link opens the calculator for its selected source.

## Optional add-ons

Open **Add-ons** above the calculator title. Both switches are off by default and can be used independently or together. The planner pauses saved targets from a disabled add-on and resumes them when you turn it back on.

- **Create Aeronautics 1.3.3** includes recipe and item data for Aeronautics, Simulated and Offroad. The Portable Engine tab gives rated RPM, stress capacity and fuel duration. **Farms** shows the Calcite generator where flowing lava meets Levitite Blend. The planner also models heated blend mixing and casting ordinary or pearlescent Levitite in place. [Release](https://modrinth.com/mod/create-aeronautics/version/demX2roU) · [Source](https://github.com/Creators-of-Aeronautics/Simulated-Project).
- **Create Crafts & Additions 1.7.2** adds Rolling Mill, Tesla Coil and Liquid Blaze Burner under Processing, Electric Pump and wiring/storage calculators under Logistics, and Electric Motor and Alternator under Power generators. Tesla Coil stages report Forge Energy as an input. Use **Netherrack (CC&A)** for the Mixer recipe with 1 cobblestone, 1 Cinder Flour and 25 mB lava per block. The example supplies Cinder Flour externally. [Release](https://modrinth.com/mod/createaddition/version/hsjVajlP) · [Source](https://github.com/mrh0/createaddition/tree/1.21.1).

**Item Transfer** covers ordinary and Smart Chutes alongside funnels and drains. Use signed fan RPM to see whether items go up or down. The throughput estimate assumes a single clear chute with ideal handoffs. Actual extraction also depends on the item stack limit, Smart Chute filtering and redstone, and available inventory. [Chute source](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/logistics/chute/ChuteBlockEntity.java) · [Smart Chute source](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/logistics/chute/SmartChuteBlockEntity.java).

## Timing assumptions

- Default server config and 20 TPS. Real throughput depends on the feed, output clearance, belt routing, and fluid and fuel supply. The Packager and Spout tools accept a separate TPS setting.
- Water wheels generate 8 or 4 RPM. Windmills generate 1–16 RPM according to sail count. Steam output depends on heat, tank size, water supply, and engines sharing the boiler. Capacity in SU is independent of the gear ratio used to reach machine RPM. The generator RPM formulas and drill timing are unchanged across the 6.0.8, 6.0.9 and 6.0.10 tags for Minecraft 1.21.1.
- The four optimized block generators use recognized lava interactions and direct collection. With the optimization active, the block stays in place and the drill rearms on its 11-tick lazy schedule. Basalt uses an upward-flowing Chute above the block to leave Soul Soil in place below. The regular drill calculator accepts a regeneration delay. [Create fluid interactions](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/AllFluids.java) · [NeoForge fluid interactions](https://github.com/neoforged/NeoForge/blob/1.21.1/src/main/java/net/neoforged/neoforge/fluids/FluidInteractionRegistry.java).
- The Packager has a 20-tick animation, 21-tick queued output, and a 40-tick independent redstone pulse cooldown. A held redstone signal retries on the lazy schedule. Payload is up to nine stacks subject to stack size and bulky-item handling.
- The Spout starts at 20 and must reach −1 before restarting. The Item Drain estimate includes travel through the block with horizontal feed. A funnel counts one tick after the configured cooldown for the next extraction attempt.
- Sequenced Assembly uses weighted output odds and consumes every ingredient again on each loop where it is specified. Precision Mechanism has a 120/150 (80%) success rate. The standalone calculator gives serial and pipelined rates. Planner machine counts represent the work required across all steps of each machine type.
- Mixer timing distinguishes continuous processing of the same recipe from an isolated batch. Crafter latency uses the number of crafters on the longest routing path. Recipe-based estimates omit waiting for inputs, outputs and redstone.

### Upstream sources

- [Create 6.0.10 release](https://github.com/Creators-of-Create/Create/releases/tag/mc1.21.1-6.0.10) and [default stress multipliers](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/AllBlocks.java).
- Rotation and delay models derive from [WaterWheelBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/kinetics/waterwheel/WaterWheelBlockEntity.java), [WindmillBearingBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/contraptions/bearing/WindmillBearingBlockEntity.java), [PoweredShaftBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/kinetics/steamEngine/PoweredShaftBlockEntity.java), [BoilerData](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/fluids/tank/BoilerData.java), [DrillBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/kinetics/drill/DrillBlockEntity.java), and [BlockBreakingKineticBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/kinetics/base/BlockBreakingKineticBlockEntity.java).
- Processing and logistics derive from the [kinetics code](https://github.com/Creators-of-Create/Create/tree/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/kinetics), [PackagerBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/logistics/packager/PackagerBlockEntity.java), [SpoutBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/fluids/spout/SpoutBlockEntity.java), [ItemDrainBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/fluids/drain/ItemDrainBlockEntity.java), [FunnelBlockEntity](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/logistics/funnel/FunnelBlockEntity.java), and [SequencedAssemblyRecipe](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/processing/sequenced/SequencedAssemblyRecipe.java).

To refresh the offline catalog and calculator presets, pass a checkout of the Create tag, a NeoForge universal JAR for material tags and the nested data JAR from the [official Minecraft version manifest](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json).

```sh
unzip -p server.jar META-INF/versions/1.21.1/server-1.21.1.jar > minecraft-data.jar
python3 scripts/import-recipes.py /path/to/Create minecraft-data.jar neoforge-21.1.219-universal.jar \
  --aeronautics create-aeronautics-bundled-1.21.1-1.3.3.jar --createaddition createaddition-1.7.2.jar \
  --diesel createdieselgenerators-1.21.1-1.3.16.jar
```

The pinned Minecraft brewing table in `scripts/data/brewing-1.21.1.json` follows `PotionBrewing` in the official Minecraft 1.21.1 server with Mojang mappings, including both branches of `addStartMix`. Create generates those mixes for each of the three bottle types and adds conversions for its two bottle-type transitions. [Create PotionMixingRecipes](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/fluids/potion/PotionMixingRecipes.java).

The app retains its [GPL-3.0 license](LICENSE). Create recipe data is derived from the [Create source catalog](https://github.com/Creators-of-Create/Create/tree/mc1.21.1-6.0.10/src/generated/resources/data/create/recipe), with the [Create MIT notice](LICENSE.create).

### Create Diesel Generators

The add-on switch loads the NeoForge 1.21.1 release, 1.3.16. The planner imports its recipes, tags, molds and liquid containers. A standard Pumpjack with equal arms supplies crude oil. The planner sizes distillation with a 1×1×3 tower and one heater, and sizes bulk fermentation with a single block. It shares the oil input and tower between diesel and gasoline when both use the same recipe. The machine tabs calculate rates for other dimensions, heat states and crank settings. [Release JAR](https://modrinth.com/mod/create-diesel-generators/version/yzsE99E2) · [1.3.16 source](https://github.com/george8188625/Create-Diesel-Generators/tree/150ff6ea6b809e6c7ce7138df5c7be9fbf807c15) · [MIT notice](LICENSE.dieselgenerators).

Engine output, throttle and the standard turbocharger multiplier follow the 1.3.16 fuel registry and server config. With Crafts & Additions enabled, Seed Oil is a Plant Oil alternative in the diesel engines and burner. The Liquid Blaze Burner uses that add-on's liquid-burning recipes for Diesel Generators fluids, including Crude Oil. [Diesel Generators fuel registry](https://github.com/george8188625/Create-Diesel-Generators/tree/150ff6ea6b809e6c7ce7138df5c7be9fbf807c15/src/main/resources/data/createdieselgenerators/createdieselgenerators/fuel_type) · [Crafts & Additions release](https://modrinth.com/mod/createaddition/version/hsjVajlP).

### Ponder recordings

Wheat, tree cutting, Deployer placement and drilling use Create's original storyboards. Five additional crop scenes adapt the Harvester schematic to their own crops. Five block generator scenes use dedicated layouts and the same Ponder API. They use the same interactive viewer as the calculator tabs. [Create storyboards](https://github.com/Creators-of-Create/Create/tree/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/infrastructure/ponder/scenes) · [Ponder source](https://github.com/Creators-of-Create/Ponder).

### Browser Ponder viewer

**Guides → Ponder** embeds `assets/ponder-web/viewer-v8.html`. Existing viewer links retain their block, scene and timestamp. Enable an add-on to see its storyboards and categories in the library. Open the **Ponder** section on a calculator or a production stage to see relevant scenes in place. [Scene registrations](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/infrastructure/ponder/AllCreatePonderScenes.java) · [Category registrations](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/infrastructure/ponder/AllCreatePonderTags.java).

The website plays all 169 Create 6.0.10 storyboards, 54 from the Aeronautics bundle, 14 from Crafts & Additions and 10 from Diesel Generators. Recordings include one frame per game tick, animated texture frames, camera changes, chapter markers, and text and control overlays. The browser replays the captured geometry with WebGL. Large recordings load in ranges alongside their textures.

#### Legacy adapter

The offline adapter remains available as a local tool. Its exporter reads the original Java storyboards, NBT structures, blockstates, models and textures, and converts storyboard operations into a timeline. Install Java 21, Pillow, NumPy and `javalang` for export. Export and playback run without launching Minecraft.

```sh
python3 -m pip install Pillow numpy javalang==0.13.0
python3 scripts/ponder-web/export.py /path/to/Create minecraft-client.jar
python3 scripts/ponder-web/export.py /path/to/Create minecraft-client.jar --scene mechanical_pump/flow --out /tmp/ponder-viewer
python3 -m http.server 3000 --directory /tmp/ponder-viewer
```

The six original Shaft and Cogwheel demos use `Recorder.java`. The remaining legacy timelines use the shared `storyboard.py` adapter. The generated catalog records unsupported callbacks and missing model data per scene. The legacy renderer approximates game lighting, particle effects and item physics. [Ponder rendering and instructions](https://github.com/Creators-of-Create/Ponder/tree/43a97d70d04de90896d42939a4306aab88c3a185/common/src/main/java/net/createmod/ponder/foundation).

#### Regenerating recordings

To regenerate the recordings on Linux, use a local Minecraft 1.21.1 installation with NeoForge 21.1.248, Java 21 and Xvfb. The exporter uses a disposable flat world on the virtual display. It loads the supplied mod JARs, discovers entries in the Ponder registry, and records the original renderers. `pack.py` uses NumPy to validate the frame data.

```sh
python3 scripts/ponder-capture/export.py \
  --installation /path/to/minecraft --mod /path/to/create-6.0.10.jar \
  --out /tmp/create-recordings
python3 scripts/ponder-capture/pack.py /tmp/create-recordings
```

For the add-on and Farm library, pass the released add-on JARs and Sable alongside Create. The registry supplies the scene, block and category names. `--namespace` selects registrations, including original Craft & Additions scenes registered for Create blocks.

```sh
python3 scripts/ponder-capture/export.py \
  --installation /path/to/minecraft --mod /path/to/create-6.0.10.jar \
  --mod /path/to/sable.jar --mod /path/to/aeronautics.jar \
  --mod /path/to/createaddition.jar --mod /path/to/dieselgenerators.jar \
  --namespace simulated --namespace offroad --namespace aeronautics \
  --namespace createaddition --namespace createdieselgenerators --namespace farm_capture \
  --farms --out /tmp/extra-recordings
python3 scripts/ponder-capture/pack.py /tmp/extra-recordings --registered \
  --out src/assets/ponder-web/capture/extras
```

Use `--include /path/to/addon-ponder.json` to add storyboard registrations. Source and resource roots are relative to the manifest. Use `namespace:path` for resources from another mod. The adapter shares selection, world, effect and overlay operations across manifests. Custom Java instructions and special models can be implemented in `storyboard.py`, `motion.py` and `renderer.js` and reused by any scene that needs them.

```json
{
  "namespace": "example",
  "label": "Example add-on",
  "sources": ["src/main/java/example/ponder"],
  "resources": ["src/main/resources", "src/generated/resources"],
  "registries": {"ExampleBlocks": "example"},
  "scenes": [
    {
      "id": "machine/intro",
      "structure": "machine/intro",
      "entry": "example.ponder.MachineScenes::intro",
      "title": "Using the machine",
      "items": ["machine"]
    }
  ]
}
```

### Interface imagery

The planner atlas and updated tab icons are rendered offline by `scripts/import-item-icons.py`. The renderer reads item-model inheritance, cuboids and NeoForge OBJ geometry, samples the original textures, and exports transparent PNGs with an orthographic camera. This workflow covers the current Mechanical Pump and Steam Engine, Chutes and Smart Chutes, and the Crafts & Additions machines. Flat item models continue to use their item sprites. [Minecraft 1.21.1 client manifest](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json) · [Create models](https://github.com/Creators-of-Create/Create/tree/mc1.21.1-6.0.10/src/main/resources/assets/create/models) · [Crafts & Additions MIT notice](LICENSE.createaddition).

    python3 -m pip install Pillow numpy
    python3 scripts/import-item-icons.py /path/to/Create minecraft-client.jar \
      --createaddition createaddition-1.7.2.jar \
      --aeronautics create-aeronautics-bundled-1.21.1-1.3.3.jar \
      --diesel createdieselgenerators-1.21.1-1.3.16.jar

The add-on options read models from the official release JARs. The repository stores the rendered PNGs and the renderer. [Create Aeronautics 1.3.3](https://modrinth.com/mod/create-aeronautics/version/demX2roU) · [Create Crafts & Additions 1.7.2](https://modrinth.com/mod/createaddition/version/hsjVajlP).

The Add-ons menu uses each project's published Modrinth icon. [Create Aeronautics](https://modrinth.com/mod/create-aeronautics) · [Create Crafts & Additions](https://modrinth.com/mod/createaddition) · [Create Diesel Generators](https://modrinth.com/mod/create-diesel-generators).

The Blaze Burner icons combine the block model with the in-world head and rod models for passive, heated and superheated states. Liquid Blaze Burner icons also include the Crafts & Additions liquid hat. [Create Blaze Burner renderer](https://github.com/Creators-of-Create/Create/blob/mc1.21.1-6.0.10/src/main/java/com/simibubi/create/content/processing/burner/BlazeBurnerRenderer.java).

Other existing navigation illustrations come from the original project and Create wiki pages. [Packager](https://mc-wiki.net/create/packager/) · [Spout](https://mc-wiki.net/create/spout/) · [Precision Mechanism](https://mc-wiki.net/create/precision-mechanism/) · [Brass Funnel](https://mc-wiki.net/create/brass-funnel/) · [Andesite Funnel](https://mc-wiki.net/create/andesite-funnel/) · [Item Drain](https://mc-wiki.net/create/item-drain/) · [Windmill Bearing](https://mc-wiki.net/create/windmill-bearing/) · [Hand Crank](https://mc-wiki.net/create/hand-crank/) · [Creative Motor](https://mc-wiki.net/create/creative-motor/) · [Water Wheel](https://mineuniverse.net/wiki/create/water-wheel) · [Large Water Wheel](https://mineuniverse.net/wiki/create/large-water-wheel) · [Copper Valve Handle](https://mineuniverse.net/wiki/create/copper-valve-handle).
