package pondercapture;

import com.mojang.blaze3d.systems.RenderSystem;
import com.mojang.blaze3d.vertex.MeshData;
import com.mojang.blaze3d.vertex.VertexConsumer;
import com.mojang.blaze3d.vertex.VertexFormatElement;
import net.createmod.catnip.animation.AnimationTickHolder;
import net.createmod.catnip.render.SuperRenderTypeBuffer;
import net.createmod.ponder.foundation.PonderIndex;
import net.createmod.ponder.foundation.PonderScene;
import net.createmod.ponder.foundation.element.InputWindowElement;
import net.createmod.ponder.foundation.element.TextWindowElement;
import net.createmod.ponder.foundation.ui.PonderUI;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.renderer.RenderType;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.phys.Vec3;
import org.joml.Matrix3f;
import org.joml.Matrix4f;
import org.joml.Vector3f;

import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.function.Supplier;
import java.util.zip.GZIPOutputStream;

public final class SceneCapture {
    private static final float PARTIAL = 0;
    private static final Vector3f LIGHT_0 = new Vector3f(0.4F, -1.0F, 0.7F).normalize();
    private static final Vector3f LIGHT_1 = new Vector3f(-0.4F, -0.5F, 0.7F).normalize();
    private static final ThreadLocal<FrameBuffers> DIRECT = new ThreadLocal<>();
    private final Minecraft minecraft;
    private final CaptureTextures textures;
    private final GuiGraphics graphics;

    private static final Field TEXT = field(TextWindowElement.class, "textGetter");
    private static final Field POINT = field(TextWindowElement.class, "vec");
    private static final Field PALETTE = field(TextWindowElement.class, "palette");
    private static final Field NEAR = field(TextWindowElement.class, "nearScene");
    private static final Field INPUT_POINT = field(InputWindowElement.class, "sceneSpace");
    private static final Field INPUT_ICON = field(InputWindowElement.class, "icon");
    private static final Field INPUT_ITEM = field(InputWindowElement.class, "item");
    private static final Field INPUT_KEY = field(InputWindowElement.class, "key");
    private static final Field CAMERA = field(PonderScene.class, "camera");

    SceneCapture(Minecraft minecraft, CaptureTextures textures) {
        this.minecraft = minecraft;
        this.textures = textures;
        this.graphics = new GuiGraphics(minecraft, minecraft.renderBuffers().bufferSource());
    }

    Recording record(PonderScene scene, String schematic, String component, Path output) throws IOException {
        List<Mesh> meshes = new ArrayList<>();
        Map<Mesh, Integer> meshIds = new HashMap<>();
        List<Frame> frames = new ArrayList<>();
        List<Caption> captions = new ArrayList<>();
        List<View> views = new ArrayList<>();
        Map<Label, Caption> active = new LinkedHashMap<>();
        String file = schematic.replace(':', '~').replace('/', '~') + "~" +
            scene.getId().getPath().replace('/', '~') + ".pcap.gz";
        int duration = Math.max(1, scene.getTotalTime());
        int[] keyframes = new int[scene.getKeyframeCount()];
        for (int i = 0; i < keyframes.length; i++)
            keyframes[i] = scene.getKeyframeTime(i);

        var related = new TreeSet<String>();
        var bounds = scene.getBounds();
        for (var pos : net.minecraft.core.BlockPos.betweenClosed(bounds.minX(), bounds.minY(), bounds.minZ(),
                bounds.maxX(), bounds.maxY(), bounds.maxZ())) {
            var block = scene.getWorld().getBlockState(pos).getBlock();
            var item = block.asItem();
            if (item != net.minecraft.world.item.Items.AIR)
                related.add(BuiltInRegistries.ITEM.getKey(item).toString());
        }
        var origin = new Vector3f();
        var scale = new Vector3f();
        AnimationTickHolder.reset();
        for (int tick = 0; tick <= duration; tick++) {
            PonderUI.ponderTicks = tick;
            var transform = scene.getTransform();
            transform.updateScreenParams(720, 480, 0);
            transform.updateSceneRVE(PARTIAL);
            PonderScene.SceneCamera camera = value(CAMERA, scene);
            camera.set(-transform.xRotation.getValue(PARTIAL), transform.yRotation.getValue(PARTIAL) + 180);
            minecraft.getEntityRenderDispatcher().prepare(scene.getWorld(), camera, null);
            minecraft.getEntityRenderDispatcher().setRenderShadow(false);
            graphics.pose().pushPose();
            FrameBuffers capture = null;
            try {
                graphics.pose().setIdentity();
                transform.apply(graphics.pose(), PARTIAL);
                var pose = graphics.pose().last();
                // Record the effective transform so animated zoom/Y offsets from add-ons survive replay.
                float zoom = pose.pose().getScale(scale).x / 30f;
                // Some scenes start at zero scale while their first camera instruction is scheduled.
                if (Float.isFinite(zoom) && zoom > .00001f) {
                    var inverse = new Matrix4f(pose.pose()).invert();
                    float offset = 1 - inverse.transformPosition(360, 240, 200, origin).y;
                    View previous = views.isEmpty() ? null : views.getLast();
                    if (previous == null || Math.abs(zoom - previous.zoom) > .0001f || Math.abs(offset - previous.offsetY) > .0001f)
                        views.add(new View(tick, zoom, offset));
                    RenderSystem.setupLevelDiffuseLighting(LIGHT_0, LIGHT_1);
                    capture = new FrameBuffers(inverse, new Matrix3f(pose.normal()).invert());
                    DIRECT.set(capture);
                    scene.renderScene(capture, graphics, PARTIAL);
                }
            } finally {
                DIRECT.remove();
                graphics.pose().popPose();
            }
            List<Integer> draws = new ArrayList<>();
            for (Vertices batch : capture == null ? List.<Vertices>of() : capture.all) {
                byte[] vertices = batch.finish();
                if (vertices.length == 0)
                    continue;
                var mesh = new Mesh(batch.material, vertices);
                draws.add(meshIds.computeIfAbsent(mesh, ignored -> {
                    meshes.add(mesh);
                    return meshes.size() - 1;
                }));
            }
            frames.add(new Frame(transform.xRotation.getValue(PARTIAL), transform.yRotation.getValue(PARTIAL), draws));
            List<Label> labels = labels(scene);
            active.keySet().retainAll(labels);
            for (Label label : labels) {
                Caption caption = active.get(label);
                if (caption == null) {
                    caption = new Caption(label, tick);
                    active.put(label, caption);
                    captions.add(caption);
                }
                caption.end = tick;
            }
            if (tick < duration) {
                PonderUI.ponderTicks = tick + 1;
                AnimationTickHolder.tick();
                scene.tick();
            }
        }
        if (meshes.isEmpty())
            throw new IOException("No vertices captured");
        Path geometry = output.resolve(file);
        try (var stream = new DataOutputStream(new GZIPOutputStream(
                new BufferedOutputStream(Files.newOutputStream(geometry)), 128 * 1024))) {
            stream.writeBytes("PCAP");
            stream.writeInt(1);
            stream.writeInt(meshes.size());
            stream.writeInt(frames.size());
            for (Mesh mesh : meshes) {
                stream.writeInt(mesh.material);
                stream.writeInt(mesh.vertices.length);
                stream.write(mesh.vertices);
            }
            for (Frame frame : frames) {
                stream.writeFloat(frame.pitch);
                stream.writeFloat(frame.yaw);
                stream.writeInt(frame.draws.size());
                for (int id : frame.draws)
                    stream.writeInt(id);
            }
        }
        return new Recording(scene.getId().toString(), schematic, scene.getTitle(), file, duration, new ArrayList<>(List.of(component)),
            new int[]{scene.getBasePlateOffsetX(), scene.getBasePlateOffsetZ(), scene.getBasePlateSize()},
            views.getFirst().zoom, views.getFirst().offsetY, keyframes, captions,
            views.size() > 1 ? views : null, List.copyOf(related), meshes.size(), Files.size(geometry));
    }

    public static boolean captureImmediate(MeshData data) {
        FrameBuffers frame = DIRECT.get();
        if (frame == null)
            return false;
        frame.immediate(data);
        return true;
    }

    private static List<Label> labels(PonderScene scene) {
        List<Label> labels = new ArrayList<>();
        scene.forEachVisible(TextWindowElement.class, element -> {
            if (element.getFade(PARTIAL) < 1 / 16f)
                return;
            Supplier<?> text = value(TEXT, element);
            Vec3 point = value(POINT, element);
            Enum<?> palette = value(PALETTE, element);
            labels.add(new Label("text", (String) text.get(), vector(point), palette.name(), null, value(NEAR, element)));
        });
        scene.forEachVisible(InputWindowElement.class, element -> {
            if (element.getFade(PARTIAL) < 1 / 16f)
                return;
            Object icon = value(INPUT_ICON, element);
            ResourceLocation key = value(INPUT_KEY, element);
            ItemStack item = value(INPUT_ITEM, element);
            String action = icon instanceof Enum<?> name ? switch (name.name()) {
                case "ICON_LMB" -> "Left-click";
                case "ICON_RMB" -> "Right-click";
                case "ICON_SCROLL" -> "Scroll";
                default -> "";
            } : "";
            String control = key != null ? PonderIndex.getLangAccess().getShared(key) : "";
            if (!control.isBlank())
                action = control + (action.isBlank() ? "" : " + " + action);
            String id = item.isEmpty() ? null : BuiltInRegistries.ITEM.getKey(item.getItem()).toString();
            if (id != null) {
                String name = item.getHoverName().getString();
                action = action.isBlank() ? name : action + " · " + name;
            }
            if (!action.isBlank())
                labels.add(new Label("control", action, vector(value(INPUT_POINT, element)), "WHITE", id, true));
        });
        return labels;
    }

    private static List<Double> vector(Vec3 point) {
        return point == null ? null : List.of(point.x, point.y, point.z);
    }

    static Field field(Class<?> owner, String name) {
        try {
            Field field = owner.getDeclaredField(name);
            field.setAccessible(true);
            return field;
        } catch (ReflectiveOperationException error) {
            throw new ExceptionInInitializerError(error);
        }
    }

    @SuppressWarnings("unchecked")
    static <T> T value(Field field, Object owner) {
        try {
            return (T) field.get(owner);
        } catch (IllegalAccessException error) {
            throw new IllegalStateException("Cannot capture Ponder overlay " + field, error);
        }
    }

    record Recording(String id, String schematic, String title, String file, int duration, List<String> components, int[] base,
                     float zoom, float offsetY, int[] keyframes, List<Caption> captions, List<View> views, List<String> related,
                     int meshCount, long bytes) {}

    private record View(int tick, float zoom, float offsetY) {}
    private record Frame(float pitch, float yaw, List<Integer> draws) {}
    private record Label(String kind, String text, List<Double> point, String color, String item, boolean near) {}

    private static final class Caption {
        final Label label;
        final int start;
        int end;
        Caption(Label label, int start) {
            this.label = label;
            this.start = start;
        }
    }

    private static final class Mesh {
        final int material;
        final byte[] vertices;
        final int hash;
        Mesh(int material, byte[] vertices) {
            this.material = material;
            this.vertices = vertices;
            this.hash = material * 31 + Arrays.hashCode(vertices);
        }
        @Override public int hashCode() { return hash; }
        @Override public boolean equals(Object other) {
            return other instanceof Mesh mesh && material == mesh.material && Arrays.equals(vertices, mesh.vertices);
        }
    }

    private final class FrameBuffers implements SuperRenderTypeBuffer {
        final List<Vertices> all = new ArrayList<>();
        final Matrix4f inverse;
        final Matrix3f inverseNormal;

        FrameBuffers(Matrix4f inverse, Matrix3f inverseNormal) {
            this.inverse = inverse;
            this.inverseNormal = inverseNormal;
        }

        @Override public VertexConsumer getBuffer(RenderType type) {
            var vertices = new Vertices(textures.material(type), inverse, inverseNormal);
            all.add(vertices);
            return vertices;
        }

        void immediate(MeshData mesh) {
            var draw = mesh.drawState();
            var format = draw.format();
            int position = format.getOffset(VertexFormatElement.POSITION);
            if (position < 0)
                return;
            int uv = format.getOffset(VertexFormatElement.UV0);
            int color = format.getOffset(VertexFormatElement.COLOR);
            int light = format.getOffset(VertexFormatElement.UV2);
            int normal = format.getOffset(VertexFormatElement.NORMAL);
            int material = textures.immediate(RenderSystem.getShaderTexture(0), uv >= 0, draw.mode());
            Matrix4f pose = new Matrix4f(inverse).mul(RenderSystem.getModelViewMatrix());
            Matrix3f normals = new Matrix3f(pose).invert().transpose();
            var vertices = new Vertices(material, pose, normals);
            var buffer = mesh.vertexBuffer().duplicate().order(ByteOrder.nativeOrder());
            float[] tint = RenderSystem.getShaderColor();
            int origin = buffer.position();
            for (int i = 0; i < draw.vertexCount(); i++) {
                int start = origin + i * format.getVertexSize();
                int pos = start + position;
                vertices.addVertex(buffer.getFloat(pos), buffer.getFloat(pos + 4), buffer.getFloat(pos + 8));
                if (uv >= 0)
                    vertices.setUv(buffer.getFloat(start + uv), buffer.getFloat(start + uv + 4));
                int c = start + color;
                vertices.setColor((int) ((color < 0 ? 255 : buffer.get(c) & 255) * tint[0]),
                    (int) ((color < 0 ? 255 : buffer.get(c + 1) & 255) * tint[1]),
                    (int) ((color < 0 ? 255 : buffer.get(c + 2) & 255) * tint[2]),
                    (int) ((color < 0 ? 255 : buffer.get(c + 3) & 255) * tint[3]));
                if (light >= 0)
                    vertices.setUv2(buffer.getShort(start + light) & 65535, buffer.getShort(start + light + 2) & 65535);
                if (normal >= 0)
                    vertices.setNormal(buffer.get(start + normal) / 127f, buffer.get(start + normal + 1) / 127f,
                        buffer.get(start + normal + 2) / 127f);
            }
            all.add(vertices);
        }

        @Override public VertexConsumer getEarlyBuffer(RenderType type) { return getBuffer(type); }
        @Override public VertexConsumer getLateBuffer(RenderType type) { return getBuffer(type); }
        @Override public void draw() {}
        @Override public void draw(RenderType type) {}
    }

    private static final class Vertices implements VertexConsumer {
        private final int material;
        private final Matrix4f positionTransform;
        private final Matrix3f normalTransform;
        private final Vector3f vector = new Vector3f();
        private final ByteArrayOutputStream stream = new ByteArrayOutputStream();
        private boolean pending;
        private float x, y, z, u, v, nx, ny, nz;
        private int red, green, blue, alpha, light;

        Vertices(int material, Matrix4f positionTransform, Matrix3f normalTransform) {
            this.material = material;
            this.positionTransform = positionTransform;
            this.normalTransform = normalTransform;
        }

        @Override public VertexConsumer addVertex(float x, float y, float z) {
            flush();
            positionTransform.transformPosition(vector.set(x, y, z));
            this.x = vector.x;
            this.y = vector.y;
            this.z = vector.z;
            u = v = nx = ny = nz = 0;
            red = green = blue = alpha = 255;
            light = 127;
            pending = true;
            return this;
        }

        @Override public VertexConsumer setColor(int red, int green, int blue, int alpha) {
            this.red = red;
            this.green = green;
            this.blue = blue;
            this.alpha = alpha;
            return this;
        }

        @Override public VertexConsumer setUv(float u, float v) {
            this.u = u;
            this.v = v;
            return this;
        }

        @Override public VertexConsumer setUv1(int u, int v) { return this; }

        @Override public VertexConsumer setUv2(int u, int v) {
            light = Math.min(127, Math.max(u, v) * 127 / 240);
            return this;
        }

        @Override public VertexConsumer setNormal(float x, float y, float z) {
            normalTransform.transform(vector.set(x, y, z));
            if (vector.lengthSquared() > 0)
                vector.normalize();
            nx = vector.x;
            ny = vector.y;
            nz = vector.z;
            return this;
        }

        byte[] finish() {
            flush();
            return stream.toByteArray();
        }

        private void flush() {
            if (!pending)
                return;
            writeFloat(x);
            writeFloat(y);
            writeFloat(z);
            writeFloat(u);
            writeFloat(v);
            stream.write(red);
            stream.write(green);
            stream.write(blue);
            stream.write(alpha);
            stream.write(Math.round(nx * 127));
            stream.write(Math.round(ny * 127));
            stream.write(Math.round(nz * 127));
            stream.write(light);
            pending = false;
        }

        private void writeFloat(float value) {
            int bits = Float.floatToIntBits(value == 0 ? 0 : value);
            stream.write(bits);
            stream.write(bits >>> 8);
            stream.write(bits >>> 16);
            stream.write(bits >>> 24);
        }
    }
}
