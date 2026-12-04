package pondercapture;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import net.createmod.ponder.api.registration.StoryBoardEntry;
import net.createmod.ponder.foundation.PonderIndex;
import net.createmod.ponder.foundation.PonderScene;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.Difficulty;
import net.minecraft.world.level.GameRules;
import net.minecraft.world.level.GameType;
import net.minecraft.world.level.LevelSettings;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.levelgen.WorldOptions;
import net.minecraft.world.level.levelgen.presets.WorldPresets;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.common.NeoForge;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Mod(value = "ponder_capture", dist = Dist.CLIENT)
public final class CaptureMod {
    static final Gson JSON = new GsonBuilder().disableHtmlEscaping().create();
    private final Path output;
    private boolean preparing;
    private boolean started;

    public CaptureMod() {
        String destination = System.getProperty("ponder.capture.output");
        output = destination == null ? null : Path.of(destination);
        if (output != null)
            NeoForge.EVENT_BUS.addListener(this::tick);
    }

    private void tick(ClientTickEvent.Post event) {
        Minecraft minecraft = Minecraft.getInstance();
        if (started)
            return;
        if (minecraft.level == null) {
            if (!preparing && minecraft.screen instanceof TitleScreen) {
                preparing = true;
                if (Boolean.getBoolean("ponder.capture.farms")) {
                    PonderIndex.addPlugin(new FarmStoryboards());
                    PonderIndex.reload();
                }
                // Supply the registry and client world used by Ponder's own virtual levels.
                GameRules rules = new GameRules();
                rules.getRule(GameRules.RULE_DOMOBSPAWNING).set(false, null);
                LevelSettings settings = new LevelSettings("Ponder export", GameType.CREATIVE, false,
                    Difficulty.PEACEFUL, true, rules, WorldDataConfiguration.DEFAULT);
                minecraft.createWorldOpenFlows().createFreshLevel("ponder-export", settings,
                    new WorldOptions(0, false, false),
                    registries -> registries.registryOrThrow(Registries.WORLD_PRESET)
                        .getHolderOrThrow(WorldPresets.FLAT).value().createWorldDimensions(), minecraft.screen);
            }
            return;
        }
        started = true;
        try {
            record(minecraft);
        } catch (Exception error) {
            throw new IllegalStateException("Ponder capture failed", error);
        } finally {
            minecraft.stop();
        }
    }

    private void record(Minecraft minecraft) throws IOException {
        Files.createDirectories(output);
        var registry = PonderIndex.getSceneAccess();
        String selected = System.getProperty("ponder.capture.scene", "");
        Set<String> namespaces = Set.of(System.getProperty("ponder.capture.namespaces", "").split(","));
        var records = new LinkedHashMap<String, SceneCapture.Recording>();
        var errors = new ArrayList<String>();
        var components = new LinkedHashMap<String, String>();
        var textures = new CaptureTextures(minecraft, output.resolve("textures"));
        var capture = new SceneCapture(minecraft, textures);
        for (var entry : registry.getRegisteredEntries()) {
            StoryBoardEntry board = entry.getValue();
            if (!namespaces.contains("") && !namespaces.contains(board.getNamespace()))
                continue;
            String schematic = board.getSchematicLocation().toString();
            if (!selected.isEmpty() && !schematic.equals(selected))
                continue;
            try {
                PonderScene scene = registry.compile(List.of(board)).getFirst();
                String key = scene.getId() + "@" + schematic;
                String component = board.getComponent().toString();
                components.putIfAbsent(component, BuiltInRegistries.ITEM.get(board.getComponent()).getDefaultInstance().getHoverName().getString());
                var existing = records.get(key);
                if (existing != null) {
                    if (!existing.components().contains(component))
                        existing.components().add(component);
                    continue;
                }
                System.out.printf("PONDER recording %s (%s) %d ticks%n", scene.getId(), schematic, scene.getTotalTime());
                var recording = capture.record(scene, schematic, component, output);
                records.put(key, recording);
            } catch (Exception error) {
                errors.add(schematic + ": " + error);
                error.printStackTrace();
            }
        }
        var tags = PonderIndex.getTagAccess();
        var categories = new ArrayList<Category>();
        for (var tag : tags.getListedTags()) {
            var items = tags.getItems(tag).stream().map(ResourceLocation::toString).filter(components::containsKey).sorted().toList();
            if (!items.isEmpty()) {
                String icon = tag.getMainItem().isEmpty() ? items.getFirst()
                    : BuiltInRegistries.ITEM.getKey(tag.getMainItem().getItem()).toString();
                categories.add(new Category(tag.getId().toString(), tag.getTitle(), icon, items));
            }
        }
        try (var writer = Files.newBufferedWriter(output.resolve("index.json"))) {
            JSON.toJson(new Index(1, List.copyOf(records.values()), textures.materials(), textures.animations(),
                components, categories, errors), writer);
        }
        System.out.printf("PONDER recorded %d scenes with %d errors%n", records.size(), errors.size());
    }

    private record Category(String id, String name, String icon, List<String> components) {}

    private record Index(int version, List<SceneCapture.Recording> scenes,
                         List<CaptureTextures.Material> materials, Map<String, AtlasAnimations.Sheet> animations,
                         Map<String, String> components, List<Category> categories,
                         List<String> errors) {}
}
