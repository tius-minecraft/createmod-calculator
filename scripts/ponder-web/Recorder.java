import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.BiConsumer;
import java.util.function.UnaryOperator;

/**
 * Headless facade for the subset of SceneBuilder used by the exported storyboards.
 * The exporter inserts the original Create methods and scene registrations here.
 */
class Recorder {
    public static void main(String[] args) {
        // INSERT SCENES
    }

    // INSERT METHODS

    static void run(String name, int width, int depth, BiConsumer<SceneBuilder, SceneBuildingUtil> storyboard) {
        SceneBuilder builder = new SceneBuilder(width, depth);
        builder.emit("scene", name);
        storyboard.accept(builder, new SceneBuildingUtil(width, depth));
        builder.emit("end");
    }

    static String encode(String text) {
        return Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8));
    }

    enum Direction {
        UP(0, 1, 0), DOWN(0, -1, 0), EAST(1, 0, 0), WEST(-1, 0, 0),
        NORTH(0, 0, -1), SOUTH(0, 0, 1);

        final Vec3 vector;
        Direction(int x, int y, int z) { vector = new Vec3(x, y, z); }
    }

    enum Axis { X, Y, Z }

    enum PonderPalette { WHITE, RED, GREEN, BLUE, FAST, MEDIUM, SLOW }
    enum Pointing { UP, DOWN, LEFT, RIGHT }

    record BlockPos(int x, int y, int z) {
        BlockPos west(int amount) { return new BlockPos(x - amount, y, z); }
        @Override public String toString() { return x + "," + y + "," + z; }
    }
    record Vec3i(int x, int y, int z) {}

    record Vec3(double x, double y, double z) {
        Vec3 add(double a, double b, double c) { return new Vec3(x + a, y + b, z + c); }
        @Override public String toString() { return x + "," + y + "," + z; }
    }

    record Selection(BlockPos from, BlockPos to) {
        @Override public String toString() { return from + "," + to; }
    }

    record SceneBuildingUtil(int width, int depth) {
        SceneBuildingUtil select() { return this; }
        SceneBuildingUtil grid() { return this; }
        SceneBuildingUtil vector() { return this; }
        BlockPos at(int x, int y, int z) { return new BlockPos(x, y, z); }
        Selection position(BlockPos pos) { return new Selection(pos, pos); }
        Selection position(int x, int y, int z) { return position(at(x, y, z)); }
        Selection fromTo(BlockPos from, BlockPos to) { return new Selection(from, to); }
        Selection cuboid(BlockPos from, Vec3i to) { return fromTo(from, at(to.x, to.y, to.z)); }
        Selection fromTo(int x, int y, int z, int x2, int y2, int z2) {
            return fromTo(at(x, y, z), at(x2, y2, z2));
        }
        Selection layer(int y) { return fromTo(0, y, 0, width - 1, y, depth - 1); }
        Vec3 of(double x, double y, double z) { return new Vec3(x, y, z); }
        Vec3 centerOf(int x, int y, int z) { return of(x + .5, y + .5, z + .5); }
        Vec3 topOf(int x, int y, int z) { return of(x + .5, y + 1, z + .5); }
        Vec3 blockSurface(BlockPos pos, Direction face) {
            Vec3 normal = face.vector;
            return of(pos.x + .5 + normal.x / 2, pos.y + .5 + normal.y / 2, pos.z + .5 + normal.z / 2);
        }
    }

    static class ShaftBlock { static final String AXIS = "axis"; }
    static class CogWheelBlock extends ShaftBlock {}
    static class EncasedShaftBlock extends ShaftBlock {}
    static class EncasedCogwheelBlock extends ShaftBlock { static final String TOP_SHAFT = "top_shaft"; }

    record BlockState(String name, Map<String, String> properties) {
        BlockState setValue(String property, Object value) {
            Map<String, String> props = new LinkedHashMap<>(properties);
            props.put(property, value.toString().toLowerCase(java.util.Locale.ROOT));
            return new BlockState(name, props);
        }
    }

    record ItemStack(String name) {}

    record BlockEntry<T>(String name) {
        BlockState getDefaultState() {
            var state = new BlockState(name, Map.of("axis", "y"));
            return name.contains("encased") && name.endsWith("cogwheel")
                ? state.setValue("bottom_shaft", false).setValue("top_shaft", false) : state;
        }
        ItemStack asStack() { return new ItemStack(name); }
    }

    static class AllBlocks {
        static final BlockEntry<CogWheelBlock> LARGE_COGWHEEL = new BlockEntry<>("create:large_cogwheel");
        static final BlockEntry<CogWheelBlock> COGWHEEL = new BlockEntry<>("create:cogwheel");
        static final BlockEntry<EncasedShaftBlock> ANDESITE_ENCASED_SHAFT = new BlockEntry<>("create:andesite_encased_shaft");
        static final BlockEntry<EncasedShaftBlock> BRASS_ENCASED_SHAFT = new BlockEntry<>("create:brass_encased_shaft");
        static final BlockEntry<EncasedCogwheelBlock> ANDESITE_ENCASED_COGWHEEL = new BlockEntry<>("create:andesite_encased_cogwheel");
        static final BlockEntry<EncasedCogwheelBlock> BRASS_ENCASED_LARGE_COGWHEEL = new BlockEntry<>("create:brass_encased_large_cogwheel");
        static final BlockEntry<?> ANDESITE_CASING = new BlockEntry<>("create:andesite_casing");
        static final BlockEntry<?> BRASS_CASING = new BlockEntry<>("create:brass_casing");
    }
    static class AllItems { static final BlockEntry<?> WRENCH = new BlockEntry<>("create:wrench"); }

    static class WorldSectionElement {}
    record ElementLink<T>(int id) {}

    static class SceneBuilder {
        int tick, section, baseX, baseZ, baseSize;
        final int width, depth;

        SceneBuilder(int width, int depth) { this.width = width; this.depth = depth; }

        void emit(String action, Object... fields) {
            StringBuilder line = new StringBuilder(action).append('\t').append(tick);
            for (Object field : fields) line.append('\t').append(field);
            System.out.println(line);
        }
    }

    static class CreateSceneBuilder {
        final SceneBuilder recorder;
        CreateSceneBuilder(SceneBuilder recorder) { this.recorder = recorder; }

        void title(String id, String text) { recorder.emit("title", id, encode(text)); }
        void configureBasePlate(int x, int z, int size) {
            recorder.baseX = x;
            recorder.baseZ = z;
            recorder.baseSize = size;
            recorder.emit("base", x, z, size);
        }
        void showBasePlate() {
            int x = recorder.baseX, z = recorder.baseZ, size = recorder.baseSize;
            SceneBuildingUtil util = new SceneBuildingUtil(recorder.width, recorder.depth);
            showSection(util.fromTo(x, 0, z, x + size - 1, 0, z + size - 1), Direction.UP);
        }
        void idle(int ticks) { recorder.tick += ticks; }
        void rotateCameraY(float degrees) { recorder.emit("camera", degrees); }
        void markAsFinished() { recorder.emit("finish"); }
        void addKeyframe() { recorder.emit("keyframe"); }
        CreateSceneBuilder world() { return this; }
        CreateSceneBuilder effects() { return this; }
        CreateSceneBuilder overlay() { return this; }
        void showSection(Selection region, Direction direction) { recorder.emit("show", region, direction.vector); }
        void hideSection(Selection region, Direction direction) { recorder.emit("hide", region, direction.vector); }
        void setKineticSpeed(Selection region, float rpm) { recorder.emit("speed", region, rpm); }

        void setBlock(BlockPos pos, BlockState state, boolean particles) {
            setBlocks(new Selection(pos, pos), state, particles);
        }
        void setBlocks(Selection region, BlockState state, boolean particles) {
            String properties = state.properties.entrySet().stream()
                .map(entry -> entry.getKey() + "=" + entry.getValue()).sorted().collect(java.util.stream.Collectors.joining(","));
            recorder.emit("block", region, state.name, properties, particles);
        }
        void cycleBlockProperty(BlockPos pos, String property) {
            recorder.emit("cycle", pos, property);
        }
        void modifyBlock(BlockPos pos, UnaryOperator<BlockState> operator, boolean particles) {
            BlockState state = operator.apply(new BlockState("unchanged", Map.of()));
            setBlock(pos, state, particles);
        }
        ElementLink<WorldSectionElement> makeSectionIndependent(Selection region) {
            ElementLink<WorldSectionElement> link = new ElementLink<>(++recorder.section);
            recorder.emit("section", region, link.id);
            return link;
        }
        ElementLink<WorldSectionElement> showIndependentSection(Selection region, Direction direction) {
            ElementLink<WorldSectionElement> link = new ElementLink<>(++recorder.section);
            recorder.emit("section", region, link.id, direction.vector);
            return link;
        }
        void moveSection(ElementLink<WorldSectionElement> link, Vec3 offset, int ticks) {
            recorder.emit("move", link.id, offset, ticks);
        }
        void rotateSection(ElementLink<WorldSectionElement> link, double x, double y, double z, int ticks) {
            recorder.emit("rotate", link.id, new Vec3(x, y, z), ticks);
        }
        void indicateSuccess(BlockPos pos) { recorder.emit("effect", "success", pos); }
        void rotationDirectionIndicator(BlockPos pos) { recorder.emit("effect", "direction", pos); }
        void rotationSpeedIndicator(BlockPos pos) { recorder.emit("effect", "speed", pos); }
        Text showText(int ticks) { return new Text(recorder, ticks); }
        Controls showControls(Vec3 point, Pointing direction, int ticks) {
            return new Controls(recorder, point, direction, ticks);
        }
    }

    record Controls(SceneBuilder recorder, Vec3 point, Pointing direction, int ticks) {
        Controls rightClick() { return this; }
        void withItem(ItemStack item) { recorder.emit("control", ticks, point, direction, item.name); }
    }

    static class Text {
        final SceneBuilder recorder;
        final int duration;
        String text = "", key = "";
        PonderPalette color = PonderPalette.WHITE;
        boolean nearby, keyframe;

        Text(SceneBuilder recorder, int duration) { this.recorder = recorder; this.duration = duration; }
        Text text(String value) { text = value; return this; }
        Text sharedText(String value) { key = value; return this; }
        Text placeNearTarget() { nearby = true; return this; }
        Text attachKeyFrame() { keyframe = true; return this; }
        Text colored(PonderPalette palette) { color = palette; return this; }
        void pointAt(Vec3 point) {
            recorder.emit("text", duration, point, color, nearby, keyframe, key, encode(text));
        }
    }
}
