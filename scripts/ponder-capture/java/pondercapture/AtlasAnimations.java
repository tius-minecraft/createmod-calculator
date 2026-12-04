package pondercapture;

import com.mojang.blaze3d.platform.NativeImage;
import net.minecraft.client.renderer.texture.SpriteContents;
import net.minecraft.client.renderer.texture.TextureAtlas;
import net.minecraft.client.renderer.texture.TextureAtlasSprite;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class AtlasAnimations {
    private static final Field SPRITES = SceneCapture.field(TextureAtlas.class, "texturesByName");
    private static final Field ANIMATION = SceneCapture.field(SpriteContents.class, "animatedTexture");
    private static final Field IMAGE = SceneCapture.field(SpriteContents.class, "originalImage");
    // Vanilla's flame layers are painted to emit light; the matching log sprites are shaded.
    private static final Set<String> FLAMES = Set.of(
        "minecraft:block/campfire_fire", "minecraft:block/soul_campfire_fire",
        "minecraft:block/fire_0", "minecraft:block/fire_1",
        "minecraft:block/soul_fire_0", "minecraft:block/soul_fire_1");

    record Sprite(String id, int x, int y, int width, int height, int start, int[] durations,
                  boolean interpolate, boolean emissive) {}
    record Sheet(String file, List<Sprite> sprites) {}

    private record Animation(TextureAtlasSprite sprite, NativeImage image, int columns, List<?> frames,
                             Field index, Field duration, boolean interpolate) {}

    static Sheet export(TextureAtlas atlas, Path output, String texture) throws IOException {
        Map<?, TextureAtlasSprite> sprites = SceneCapture.value(SPRITES, atlas);
        var animations = new ArrayList<Animation>();
        for (var sprite : sprites.values().stream().sorted(Comparator.comparing(value -> value.contents().name())).toList()) {
            SpriteContents contents = sprite.contents();
            Object animation = SceneCapture.value(ANIMATION, contents);
            if (animation == null)
                continue;
            Class<?> type = animation.getClass();
            List<?> frames = SceneCapture.value(SceneCapture.field(type, "frames"), animation);
            Class<?> frame = frames.getFirst().getClass();
            animations.add(new Animation(sprite, SceneCapture.value(IMAGE, contents),
                SceneCapture.value(SceneCapture.field(type, "frameRowSize"), animation), frames,
                SceneCapture.field(frame, "index"), SceneCapture.field(frame, "time"),
                SceneCapture.value(SceneCapture.field(type, "interpolateFrames"), animation)));
        }
        if (animations.isEmpty())
            return null;
        // Write frames in playback order. A fixed row pitch keeps the browser's reads contiguous.
        int width = animations.stream().mapToInt(value -> value.sprite.contents().width()).max().orElseThrow();
        int height = animations.stream().mapToInt(value -> value.sprite.contents().height() * value.frames.size()).sum();
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        var exported = new ArrayList<Sprite>();
        int row = 0;
        for (var animation : animations) {
            var sprite = animation.sprite;
            int w = sprite.contents().width(), h = sprite.contents().height();
            int[] durations = new int[animation.frames.size()];
            String id = sprite.contents().name().toString();
            exported.add(new Sprite(id, sprite.getX(), sprite.getY(), w, h, row, durations,
                animation.interpolate, FLAMES.contains(id)));
            int i = 0;
            for (var frame : animation.frames) {
                durations[i++] = SceneCapture.value(animation.duration, frame);
                int index = SceneCapture.value(animation.index, frame);
                int x0 = index % animation.columns * w, y0 = index / animation.columns * h;
                for (int y = 0; y < h; y++)
                    for (int x = 0; x < w; x++) {
                        int abgr = animation.image.getPixelRGBA(x0 + x, y0 + y);
                        image.setRGB(x, row + y, (abgr & 0xff00ff00) | ((abgr >>> 16) & 255) | ((abgr & 255) << 16));
                    }
                row += h;
            }
        }
        // Keep this as an ordinary image asset and avoid browser limits on extremely tall PNGs.
        int rows = Math.min(height, 2048);
        if (height > rows) {
            var tiled = new BufferedImage(width * ((height + rows - 1) / rows), rows, BufferedImage.TYPE_INT_ARGB);
            for (int y = 0; y < height; y++)
                tiled.setRGB(y / rows * width, y % rows, width, 1, image.getRGB(0, y, width, 1, null, 0, width), 0, width);
            image = tiled;
        }
        String file = texture.replace(".png", "-animation.png");
        ImageIO.write(image, "png", output.resolve(file).toFile());
        return new Sheet(file, exported);
    }
}
