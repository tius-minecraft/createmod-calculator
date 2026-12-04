package pondercapture;

import net.minecraft.client.Minecraft;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.client.renderer.texture.TextureAtlas;
import net.minecraft.resources.ResourceLocation;
import com.mojang.blaze3d.vertex.VertexFormat;
import org.lwjgl.opengl.GL11;
import org.lwjgl.system.MemoryUtil;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

final class CaptureTextures {
    record Material(String texture, String resource, String mode, boolean translucent, boolean cull, boolean repeat,
                    boolean depthTest, boolean depthWrite) {}

    private final Minecraft minecraft;
    private final Path output;
    private final Map<RenderType, Integer> types = new IdentityHashMap<>();
    private final Map<Integer, String> images = new HashMap<>();
    private final Map<String, AtlasAnimations.Sheet> animations = new HashMap<>();
    private final Map<Material, Integer> materialIds = new HashMap<>();
    private final List<Material> materials = new ArrayList<>();

    CaptureTextures(Minecraft minecraft, Path output) throws IOException {
        this.minecraft = minecraft;
        this.output = output;
        Files.createDirectories(output);
    }

    List<Material> materials() {
        return materials;
    }

    Map<String, AtlasAnimations.Sheet> animations() {
        return animations;
    }

    int material(RenderType type) {
        return types.computeIfAbsent(type, this::register);
    }

    private int register(RenderType type) {
        String description = type.toString();
        ResourceLocation location = texture(type);
        String texture = null;
        if (location != null) {
            var source = minecraft.getTextureManager().getTexture(location);
            texture = images.computeIfAbsent(source.getId(), this::dump);
            if (texture != null && source instanceof TextureAtlas atlas) {
                animations.computeIfAbsent(texture, name -> {
                    try {
                        return AtlasAnimations.export(atlas, output, name);
                    } catch (IOException error) {
                        throw new UncheckedIOException(error);
                    }
                });
            }
        }
        boolean translucent = description.contains("translucent_transparency") || description.contains("additive_transparency")
            || description.contains("lightning_transparency") || description.contains("glint_transparency");
        return intern(new Material(texture, location == null ? null : location.toString(), type.mode().name(),
            translucent, description.contains("cull[true]"), !description.contains("textures/atlas/"),
            !description.contains("depth_test[always]"), !description.contains("write_mask_state[true, false]")));
    }

    int immediate(int textureId, boolean textured, VertexFormat.Mode mode) {
        String texture = textured && textureId > 0 ? images.computeIfAbsent(textureId, this::dump) : null;
        return intern(new Material(texture, null, mode.name(), GL11.glIsEnabled(GL11.GL_BLEND),
            GL11.glIsEnabled(GL11.GL_CULL_FACE), false, GL11.glIsEnabled(GL11.GL_DEPTH_TEST),
            GL11.glGetBoolean(GL11.GL_DEPTH_WRITEMASK)));
    }

    private int intern(Material material) {
        return materialIds.computeIfAbsent(material, ignored -> {
            int index = materials.size();
            materials.add(material);
            return index;
        });
    }

    private static ResourceLocation texture(RenderType type) {
        try {
            Field state = type.getClass().getDeclaredField("state");
            state.setAccessible(true);
            Object composite = state.get(type);
            Field texture = composite.getClass().getDeclaredField("textureState");
            texture.setAccessible(true);
            Object shard = texture.get(composite);
            for (Class<?> current = shard.getClass(); current != null; current = current.getSuperclass()) {
                try {
                    Method method = current.getDeclaredMethod("cutoutTexture");
                    method.setAccessible(true);
                    Object value = ((Optional<?>) method.invoke(shard)).orElse(null);
                    if (value instanceof ResourceLocation location)
                        return location;
                    break;
                } catch (NoSuchMethodException ignored) {
                    // Search the parent render-state shard.
                }
            }
            // Multi-texture particle and entity passes name the sampled texture in the shard.
            var matches = java.util.regex.Pattern.compile("[a-z0-9_.-]+:textures/[a-z0-9_/.-]+\\.png").matcher(shard.toString());
            return matches.find() ? ResourceLocation.parse(matches.group()) : null;
        } catch (NoSuchFieldException ignored) {
            return null;
        } catch (ReflectiveOperationException error) {
            throw new IllegalStateException("Cannot inspect render type " + type, error);
        }
    }

    private String dump(int id) {
        int previous = GL11.glGetInteger(GL11.GL_TEXTURE_BINDING_2D);
        GL11.glBindTexture(GL11.GL_TEXTURE_2D, id);
        try {
            int width = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_WIDTH);
            int height = GL11.glGetTexLevelParameteri(GL11.GL_TEXTURE_2D, 0, GL11.GL_TEXTURE_HEIGHT);
            if (width <= 0 || height <= 0)
                return null;
            var bytes = MemoryUtil.memAlloc(Math.multiplyExact(Math.multiplyExact(width, height), 4));
            try {
                GL11.glGetTexImage(GL11.GL_TEXTURE_2D, 0, GL11.GL_RGBA, GL11.GL_UNSIGNED_BYTE, bytes);
                var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
                for (int y = 0; y < height; y++)
                    for (int x = 0; x < width; x++) {
                        int red = bytes.get() & 255, green = bytes.get() & 255, blue = bytes.get() & 255, alpha = bytes.get() & 255;
                        image.setRGB(x, y, (alpha << 24) | (red << 16) | (green << 8) | blue);
                    }
                String filename = images.size() + ".png";
                ImageIO.write(image, "png", output.resolve(filename).toFile());
                return filename;
            } finally {
                MemoryUtil.memFree(bytes);
            }
        } catch (IOException error) {
            throw new UncheckedIOException(error);
        } finally {
            GL11.glBindTexture(GL11.GL_TEXTURE_2D, previous);
        }
    }
}
