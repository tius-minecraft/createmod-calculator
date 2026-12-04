package guidecapture;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import pondercapture.FarmStoryboards;
import net.createmod.ponder.foundation.PonderIndex;
import net.createmod.ponder.foundation.PonderScene;
import net.createmod.ponder.foundation.ui.PonderUI;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.resources.ResourceLocation;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.common.NeoForge;

@Mod(value = "farm_capture", dist = Dist.CLIENT)
public class CaptureMod {
    private static final Path REQUEST = Path.of("capture-request.txt");
    private static final Path RESPONSE = Path.of("capture-response.txt");
    private static boolean registered;

    public CaptureMod() {
        NeoForge.EVENT_BUS.addListener(this::tick);
    }

    private void tick(ClientTickEvent.Post event) {
        Minecraft minecraft = Minecraft.getInstance();
        if (!registered && (minecraft.level != null || minecraft.screen instanceof TitleScreen)) {
            PonderIndex.addPlugin(new FarmStoryboards());
            PonderIndex.reload();
            registered = true;
        }
        if (!registered || minecraft.level == null || !Files.isRegularFile(REQUEST)) return;
        try {
            String request = Files.readString(REQUEST).trim();
            Files.delete(REQUEST);
            String[] params = request.split("\\s+");
            ResourceLocation component = ResourceLocation.parse(params[0]);
            List<PonderScene> scenes = PonderIndex.getSceneAccess().compile(component);
            PonderScene scene = scenes.stream()
                .filter(candidate -> params.length < 2 || candidate.getId().getPath().equals(params[1]))
                .findFirst().orElseThrow(() -> new IllegalArgumentException(scenes.stream().map(s -> s.getId().toString()).toList().toString()));
            scene.setNextUpEnabled(false);
            scene.builder().scaleSceneView(scene.getScaleFactor() * (params[0].equals("create:mechanical_saw") ? 1.07f : 1.16f));
            minecraft.setScreen(new CaptureScreen(scene));
            Files.writeString(RESPONSE, scene.getId() + " " + scene.getTotalTime());
        } catch (Exception exception) {
            exception.printStackTrace();
            try { Files.writeString(RESPONSE, "Error " + exception); } catch (Exception ignored) {}
        }
    }

    private static class CaptureScreen extends PonderUI {
        CaptureScreen(PonderScene scene) { super(List.of(scene)); }
        @Override
        protected void renderWidgets(GuiGraphics graphics, int x, int y, float partialTicks) {}

        @Override
        public void renderBackground(GuiGraphics graphics, int x, int y, float partialTicks) {
            graphics.fillGradient(0, 0, width, height, 0xff2f2934, 0xff1b1720);
        }
    }

}
