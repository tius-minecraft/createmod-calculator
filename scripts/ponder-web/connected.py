"""Create's sprite shifts and the per-face adjacency required by its CT types."""
from storyboard import DIRECTIONS, offset

POSITIVE = {'east', 'up', 'south'}
CLOCKWISE = {'north': 'east', 'east': 'south', 'south': 'west', 'west': 'north'}
CASINGS = {'andesite_casing', 'brass_casing', 'copper_casing', 'railway_casing', 'creative_casing',
           'shadow_steel_casing', 'refined_radiance_casing'}
CHASSIS = {'linear_chassis', 'secondary_linear_chassis'}
WINDOWS = {'framed_glass', 'horizontal_framed_glass', 'vertical_framed_glass', 'ornate_iron_window',
           'industrial_iron_window', 'weathered_iron_window'}


def axis(direction):
    return 'xyz'[next(i for i, value in enumerate(DIRECTIONS[direction]) if value)]


def flip(vector):
    return tuple(-v for v in vector)


def shift(source, scheme, target=None):
    target = target or source + '_connected'
    return ('create:block/' + source, 'create:block/' + target, scheme)


def index(scheme, connects, right, up):
    u, d = connects(up), connects(flip(up))
    l, r = connects(flip(right)), connects(right)
    if scheme == 'vertical':
        return 2, int(u) + 2 * d
    if scheme == 'horizontal':
        return 2, int(r) + 2 * l
    if scheme == 'horizontal_kryppers':
        return 2, 1 if l and r else 3 if l else 2 if r else 0
    if scheme == 'rectangle':
        x = 2 if l and r else 3 if l else 1 if r else 0
        y = 1 if u and d else 2 if u else 0 if d else 3
        return 4, x + 4 * y
    tl = u and l and connects(offset(up, right, -1))
    tr = u and r and connects(offset(up, right))
    bl = d and l and connects(offset(flip(up), right, -1))
    br = d and r and connects(offset(flip(up), right))
    borders = 4 - sum((u, d, l, r))
    x, y = int(u) + 2 * d, int(l) + 2 * r
    if borders == 0:
        x, y = x + tr + 2 * tl, y + bl + 2 * br
    elif borders == 1:
        for missing, first, second, row in ((not r, bl, tl, 4), (not l, br, tr, 5),
                                            (not d, tl, tr, 6), (not u, bl, br, 7)):
            if missing and (first or second):
                return 8, int(first) + 2 * second - 1 + 8 * row
    elif borders == 2 and (tl or tr or bl or br):
        x += 3
    return 8, x + 8 * y


def casing(state, face):
    name = state.name.removeprefix('create:')
    if name in CASINGS:
        if name == 'railway_casing' and axis(face) != 'y':
            return name + '_side'
        return name
    material, _, kind = name.partition('_encased_')
    if kind == 'shaft' and axis(face) != state.props.get('axis'):
        return material + '_casing'
    if kind in ('cogwheel', 'large_cogwheel') and axis(face) == state.props.get('axis'):
        if state.props.get('top_shaft' if face in POSITIVE else 'bottom_shaft') != 'true':
            return material + '_casing'
    if name == 'gearbox' and axis(face) == state.props.get('axis'):
        return 'andesite_casing'
    if name == 'encased_fluid_pipe' and state.props.get(face) != 'true':
        return 'copper_casing'
    return None


def contextual(name):
    if not name.startswith('create:'):
        return False
    name = name.split(':')[1]
    return (name in CASINGS | CHASSIS | WINDOWS | {'mechanical_crafter', 'item_vault', 'gearbox', 'encased_fluid_pipe'}
            or '_encased_' in name or name.endswith(('_scaffolding', '_window', '_pillar')) or name.startswith('layered_'))


def scene_textures(world, pos, state):
    name = state.name.split(':')[-1]
    props = state.props
    block_axis = props.get('axis', 'y')
    result = []
    for face, normal in DIRECTIONS.items():
        face_axis = axis(face)
        vertical = face_axis == 'y'
        positive = face in POSITIVE
        h, v = 'south' if face_axis == 'x' else 'west', 'north' if vertical else 'up'
        reverse_h = reverse_v = False
        culling = False
        rules = []

        def matches(other_pos, other):
            return other.name == state.name

        material = casing(state, face)
        if material:
            rules.append(shift(material, 'rectangle' if material == 'creative_casing' else 'omni'))
            def matches(other_pos, other):
                return casing(other, face) == material
        if material and name.endswith(('_encased_large_cogwheel', '_encased_cogwheel')):
            reverse_h = reverse_v = block_axis != 'y' and not vertical and positive
        if name in ('andesite_encased_cogwheel', 'brass_encased_cogwheel') and face_axis != block_axis:
            original = name + '_side'
            horizontal = block_axis == 'x' or block_axis == 'z' and face_axis == 'x'
            rules.append(shift(original, 'horizontal' if horizontal else 'vertical'))
            reverse_v = not positive if block_axis == 'x' and face_axis == 'z' else block_axis != 'y' and not vertical and positive
            reverse_h = block_axis == 'y' and not vertical or block_axis == 'z' and face == 'down' or block_axis != 'y' and not vertical and positive
            def matches(other_pos, other):
                adjacent = world.states.get(offset(other_pos, normal))
                return (state.name == other.name and other.props.get('axis') == block_axis
                        or adjacent is not None and adjacent.name.endswith(':large_cogwheel') and adjacent.props.get('axis') == block_axis)
        if name == 'mechanical_crafter':
            facing = props.get('facing', 'north')
            if face_axis == axis(facing):
                rules.append(shift('brass_casing', 'omni'))
            else:
                horizontal = vertical and axis(facing) == 'z'
                rules.append(shift('crafter_side', 'horizontal' if horizontal else 'vertical'))
            reverse_h = reverse_v = vertical and ((facing not in POSITIVE) != (face == 'down' and axis(facing) == 'z'))
            def matches(other_pos, other):
                return (state.name == other.name and props.get('facing') == other.props.get('facing')
                        and world.crafters.get(pos, pos) == world.crafters.get(other_pos, other_pos))
        if name == 'item_vault':
            size = 'large' if props.get('large') == 'true' else 'medium'
            side = 'front' if face_axis == block_axis else {'up': 'top', 'down': 'bottom'}.get(face, 'side')
            rules.append(shift(f'vault/vault_{side}_small', 'rectangle', f'vault/vault_{side}_{size}'))
            if vertical and block_axis == 'x':
                h, v = CLOCKWISE[h], CLOCKWISE[v]
            elif not vertical and face_axis != block_axis:
                h, v = 'up' if positive else 'down', 'east' if block_axis == 'x' else 'north'
            culling = True
            def matches(other_pos, other):
                return (other == state and world.groups.get(pos) is not None
                        and world.groups.get(pos) == world.groups.get(other_pos))
        if name in CHASSIS:
            if face_axis == block_axis:
                texture = 'linear_chassis_end'
                rules.extend((shift(texture, 'omni'), shift(texture + '_sticky', 'omni')))
                reverse_h = reverse_v = block_axis != 'y' and positive
            else:
                rules.append(shift(name + '_side', 'omni'))
                v = {'x': 'east', 'y': 'up', 'z': 'south'}[block_axis]
                if block_axis != 'y':
                    h = ('north' if block_axis == 'x' else 'east') if vertical else 'down'
                    reverse_v = face == 'down'
                    reverse_h = reverse_v or block_axis == 'x' and not vertical
            def matches(other_pos, other):
                return other.props.get('axis') == block_axis and (other.name == state.name or
                    (face_axis != block_axis and other.name.removeprefix('create:') in CHASSIS))
        if name in WINDOWS or name.endswith('_window'):
            if name.endswith('framed_glass'):
                variant = name.removesuffix('_framed_glass')
                scheme = {'vertical': 'vertical', 'horizontal': 'horizontal_kryppers'}.get(variant, 'omni')
                rules.append(shift('palettes/framed_glass', scheme, 'palettes/' + name + '_connected'))
            elif name == 'weathered_iron_window':
                rules.append(shift('palettes/' + name, 'rectangle', 'palettes/' + name + '_1_connected'))
            else:
                rules.append(shift('palettes/' + name, 'rectangle' if name == 'industrial_iron_window' else 'vertical'))
            culling = True
        if name.endswith('_scaffolding'):
            stem = name.replace('_scaffolding', '_scaffold')
            if vertical:
                rules.append(shift(name.replace('_scaffolding', '_casing'), 'omni'))
            else:
                for suffix in ('', '_inside'):
                    rules.append(shift('scaffold/' + stem + suffix, 'horizontal'))
        if name.startswith('layered_') or name.endswith('_pillar'):
            stone = name.removeprefix('layered_').removesuffix('_pillar')
            if face_axis == block_axis:
                rules.append(shift('palettes/stone_types/cap/' + stone + '_cut_cap', 'omni'))
            else:
                variant = 'layered' if name.startswith('layered_') else 'pillar'
                rules.append(shift(f'palettes/stone_types/{variant}/{stone}_cut_{variant}', 'omni'))
        if not rules:
            continue

        def connects(delta):
            other_pos = offset(pos, delta)
            other = world.states.get(other_pos)
            return other is not None and matches(other_pos, other)

        if culling and connects(normal):
            result.append((face, -1))
            continue
        right, up = DIRECTIONS[h], DIRECTIONS[v]
        if (positive or face == 'down') != reverse_h:
            right = flip(right)
        if (face == 'down') != reverse_v:
            up = flip(up)
        result.append((face, tuple((source, target, *index(scheme, connects, right, up)) for source, target, scheme in rules)))
    return tuple(result)
