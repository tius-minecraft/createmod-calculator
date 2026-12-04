"""Resolve model data that depends on the blocks surrounding a storyboard cell."""
from collections import Counter

import connected
from storyboard import DIRECTIONS, State, offset

TANKS = {'create:fluid_tank', 'create:creative_fluid_tank'}
MULTIBLOCKS = TANKS | {'create:item_vault'}
PIPES = {'create:fluid_pipe', 'create:glass_fluid_pipe', 'create:encased_fluid_pipe', 'create:smart_fluid_pipe',
         'create:fluid_valve', 'create:mechanical_pump'}
LIQUIDS = {'minecraft:water', 'minecraft:lava', 'create:honey', 'create:chocolate'}
FLUID_HANDLERS = TANKS | {'create:basin', 'create:spout', 'create:item_drain', 'create:portable_fluid_interface'}
OPPOSITE = {name: next(other for other, vec in DIRECTIONS.items() if vec == tuple(-v for v in direction))
            for name, direction in DIRECTIONS.items()}
AIR = State('minecraft:air', {})
CARDINAL = tuple(DIRECTIONS.values())
NEIGHBORS = tuple((x, y, z) for x in range(-1, 2) for y in (-1, 0, 1) for z in range(-1, 2))


def nbt_position(value):
    if isinstance(value, dict):
        return tuple(value.get(axis, 0) for axis in 'XYZ')
    if isinstance(value, list) and len(value) == 3:
        return tuple(value)
    return None


def axis_of(direction):
    return 'xyz'[next(i for i, value in enumerate(DIRECTIONS[direction]) if value)]


def pipe_ends(state):
    if state.name in ('create:fluid_pipe', 'create:encased_fluid_pipe'):
        return {face for face in DIRECTIONS if state.props.get(face) == 'true'}
    if state.name not in PIPES:
        return set()
    facing = state.props.get('facing', 'up')
    axis = state.props.get('axis', axis_of(facing))
    if state.name == 'create:fluid_valve':
        options = [a for a in 'xyz' if a != axis]
        axis = options[state.props.get('axis_along_first') != 'true']
    return {face for face in DIRECTIONS if axis_of(face) == axis}


class WorldModels:
    def __init__(self, models, original, nbt):
        self.models = models
        self.original = original
        self.states = original.copy()
        self.nbt = nbt
        self.model_data = {pos: dict(data) for pos, data in nbt.items()}
        self.sources = self.input_directions()
        self.groups = {pos: nbt_position(data.get('Controller') or data.get('LastKnownPos'))
                       for pos, data in nbt.items() if original.get(pos, AIR).name in MULTIBLOCKS}
        self.crafters = {
            pos: offset(pos, nbt_position(data.get('ConnectedInput', {}).get('Data', [{}])[0]) or (0, 0, 0))
            for pos, data in nbt.items() if original.get(pos, AIR).name == 'create:mechanical_crafter'
            and data.get('ConnectedInput', {}).get('Data')
        }

    def input_directions(self):
        sources = {pos: raw for pos, fields in self.nbt.items() if (raw := nbt_position(fields.get('Source'))) is not None}
        origins = Counter()
        for pos, raw in sources.items():
            for delta in CARDINAL:
                neighbor = offset(pos, delta)
                if 'Speed' in self.nbt.get(neighbor, {}):
                    origins[offset(raw, neighbor, -1)] += 1
        for pos, fields in self.nbt.items():
            if (world := nbt_position(fields.get('LastKnownPos'))) and 'Speed' in fields:
                origins[offset(world, pos, -1)] += 2
        if not origins:
            return {}
        origin = origins.most_common(1)[0][0]
        relative = {pos: offset(offset(raw, origin, -1), pos, -1) for pos, raw in sources.items()}
        return {pos: direction for pos, direction in relative.items() if direction in CARDINAL}

    def model(self, pos):
        state = self.states.get(pos, AIR)
        if state.name == 'create:belt':
            fields = self.model_data.get(pos, {})
            return self.models.resolve(state, features=tuple((name, fields[name]) for name in ('Casing', 'Covered', 'Dye') if name in fields))
        if state.name in ('create:water_wheel', 'create:large_water_wheel'):
            data = self.model_data.get(pos, {})
            material = data.get('wheelMaterial', data.get('Material', {}).get('Name', 'minecraft:oak_planks'))
            return self.models.resolve(state, features=(('wheelMaterial', material),))
        if state.name in TANKS:
            return self.models.resolve(state, connected=self.tank_textures(pos, state))
        textures = connected.scene_textures(self, pos, state) if connected.contextual(state.name) else ()
        if state.name in PIPES:
            return self.models.resolve(state, connected=textures, fittings=self.pipe_fittings(pos, state))
        if state.name in LIQUIDS:
            heights, sides = self.fluid_shape(pos, state.name)
            return self.models.resolve(state, fluid=(heights, sides))
        if state.name == 'create:mechanical_crafter':
            facing = state.props.get('facing', 'north')
            right = {'north': 'east', 'east': 'south', 'south': 'west', 'west': 'north'}[facing]
            pointing = state.props.get('pointing', 'up')
            direction = {'up': 'up', 'down': 'down', 'right': right, 'left': OPPOSITE[right]}[pointing]
            other = self.states.get(offset(pos, DIRECTIONS[direction]), AIR)
            reverse = {'up': 'down', 'down': 'up', 'left': 'right', 'right': 'left'}
            target = (other.name == state.name and other.props.get('facing') == facing
                      and other.props.get('pointing', 'up') != reverse[pointing])
            return self.models.resolve(state, connected=textures, features=(('target', target),))
        return self.models.resolve(state, connected=textures)

    def toggle_crafters(self, first, second):
        controller = self.crafters.get(first, first)
        other = self.crafters.get(second, second)
        def group(root):
            return {pos for pos, owner in self.crafters.items() if owner == root} | {root}
        affected = group(controller) | group(other)
        if controller != other:
            self.crafters.update(dict.fromkeys(affected, controller))
        else:
            remaining, visited, pending = affected - {first, second}, {second}, [second]
            while pending:
                current = pending.pop()
                for direction in CARDINAL:
                    neighbor = offset(current, direction)
                    if neighbor in remaining:
                        remaining.remove(neighbor)
                        visited.add(neighbor)
                        pending.append(neighbor)
            self.crafters.update(dict.fromkeys(remaining | {first}, first))
            self.crafters.update(dict.fromkeys(visited, second))
        return affected

    def contextual(self, pos):
        name = self.states.get(pos, AIR).name
        return name in (TANKS | PIPES | LIQUIDS) or connected.contextual(name)

    def tank_textures(self, pos, state):
        def connected(delta):
            other_pos = offset(pos, delta)
            other = self.states.get(other_pos, AIR)
            if state.name != other.name:
                return False
            own, neighbor = self.groups.get(pos), self.groups.get(other_pos)
            if own is not None and neighbor is not None:
                return own == neighbor
            if delta[1]:
                end, start = ('top', 'bottom') if delta[1] > 0 else ('bottom', 'top')
                return state.props.get(end) != 'true' and other.props.get(start) != 'true'
            return False

        results = []
        for face, normal in DIRECTIONS.items():
            vertical = face in ('up', 'down')
            if connected(normal):
                results.append((face, -1))
                continue
            right = DIRECTIONS['south' if axis_of(face) == 'x' else 'west']
            up = DIRECTIONS['north' if vertical else 'up']
            if face in ('up', 'down', 'east', 'south'):
                right = tuple(-v for v in right)
            if face == 'down':
                up = tuple(-v for v in up)
            left, right = connected(tuple(-v for v in right)), connected(right)
            up, down = connected(up), connected(tuple(-v for v in up))
            x = 2 if left and right else 3 if left else 1 if right else 0
            y = 1 if up and down else 2 if up else 0 if down else 3
            textures = ('fluid_tank', 'fluid_tank_top', 'fluid_tank_inner', 'creative_fluid_tank')
            rules = tuple((f'create:block/{name}', f'create:block/{name}_connected', 4, x + 4 * y) for name in textures)
            results.append((face, rules))
        return tuple(results)

    def pipe_fittings(self, pos, state):
        ends = pipe_ends(state)
        straight = len(ends) == 2 and len({axis_of(d) for d in ends}) == 1
        result = []
        if state.name == 'create:fluid_pipe' and any(sum(axis_of(d) != axis for d in ends) > 2 for axis in 'xyz'):
            result.append('casing')
        for face in sorted(ends):
            other = self.states.get(offset(pos, DIRECTIONS[face]), AIR)
            joins = OPPOSITE[face] in pipe_ends(other)
            drain = other.name in FLUID_HANDLERS
            if state.name == 'create:encased_fluid_pipe':
                parts = ('drain',) if drain else ()
            elif other.name == 'create:mechanical_pump' and other.props.get('facing') == OPPOSITE[face]:
                parts = ('rim_connector',) if state.name == 'create:fluid_pipe' else ()
            elif state.name == 'create:fluid_pipe':
                if joins and other.name == 'create:fluid_pipe':
                    parts = ('connection',) if straight else ('rim_connector',)
                elif drain:
                    parts = ('rim_connector', 'drain')
                elif joins and other.name != 'create:encased_fluid_pipe' and other.name != 'create:glass_fluid_pipe':
                    parts = ('rim_connector',)
                else:
                    parts = ('rim_connector', 'rim')
            elif joins or state.name == 'create:fluid_valve':
                parts = ()
            else:
                parts = ('drain',) if drain else ('rim',)
            result.extend(part + '/' + face for part in parts)
        return tuple(result)

    def fluid_shape(self, pos, fluid):
        def is_fluid(p):
            state = self.states.get(p, AIR)
            return state.name == fluid or (fluid == 'minecraft:water' and state.props.get('waterlogged') == 'true')

        def height(p):
            state = self.states.get(p, AIR)
            if not is_fluid(p):
                return 0 if state.name == AIR.name or state.name in LIQUIDS or state.name.endswith(('_sign', '_fence', '_torch')) else -1
            if is_fluid(offset(p, (0, 1, 0))):
                return 1
            level = int(state.props.get('level', 0))
            return (8 - (level if level < 8 else 0)) / 9

        own = height(pos)
        heights = []
        for x, z in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            neighbors = [height(offset(pos, direction)) for direction in ((x, 0, 0), (0, 0, z))]
            if own == 1 or 1 in neighbors:
                heights.append(1)
                continue
            diagonal = height(offset(pos, (x, 0, z))) if max(neighbors) > 0 else -1
            samples = [value for value in [own, *neighbors, diagonal] if value >= 0]
            if 1 in samples:
                heights.append(1)
                continue
            weight = sum(10 if h >= .8 else 1 for h in samples)
            heights.append(round(sum(h * (10 if h >= .8 else 1) for h in samples) / weight, 4))
        sides = tuple(name for name, deal in DIRECTIONS.items() if not is_fluid(offset(pos, deal)))
        return tuple(heights), sides
