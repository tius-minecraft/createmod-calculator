"""Export browser timelines and their shared model pack from Create's original Java source."""
from functools import lru_cache
import json
import re

from catalog import preview_models
from nbt import load
from sourcepacks import schematic
from storyboard import DIRECTIONS, Helper, Java, Runtime, Source, State, offset
from render_item_model import tint_for
from world_models import LIQUIDS, NEIGHBORS, OPPOSITE, TANKS, WorldModels, axis_of, nbt_position


ROTATIONS = {'up': (0, 0), 'down': (180, 0), 'north': (90, 0), 'east': (90, 90),
             'south': (90, 180), 'west': (90, 270)}
HORIZONTAL_ANGLES = {'north': 180, 'south': 0, 'east': 90, 'west': 270}
PART_FACING = {'up': (90, 0), 'down': (-90, 0), 'north': (0, 180), 'south': (0, 0),
               'east': (0, -90), 'west': (0, 90)}
SHAFT_BLOCKS = {'encased_chain_drive', 'adjustable_chain_gearshift', 'sequenced_gearshift', 'mechanical_press', 'deployer',
                'mechanical_saw', 'mechanical_piston', 'sticky_mechanical_piston', 'rotation_speed_controller',
                'powered_shaft', 'fluid_valve', 'turntable', 'flywheel'}
MOVING_MODELS = {
    'mechanical_pump': ('mechanical_pump/cog',),
    'mechanical_drill': ('mechanical_drill/head',),
    'millstone': ('millstone/inner',),
    'gantry_carriage': ('gantry_carriage/wheels',), 'mechanical_roller': ('mechanical_roller/wheel',),
}
ACTORS = {
    'mechanical_press': ('press', ('mechanical_press/head',)),
    'mechanical_mixer': ('mixer', ('mechanical_mixer/pole', 'mechanical_mixer/head')),
    'deployer': ('moveDeployer', ('deployer/pole', 'deployer/hand_pointing')),
    'mechanical_bearing': ('rotateBearing', ('bearing/top',)),
    'windmill_bearing': ('rotateBearing', ('bearing/top_wooden',)),
    'clockwork_bearing': ('rotateBearing', ('bearing/top',)),
    'rope_pulley': ('movePulley', ('rope_pulley/rope', 'rope_pulley/pulley_magnet')),
    'hose_pulley': ('movePulley', ('hose_pulley/rope', 'hose_pulley/pulley_magnet')),
    'elevator_pulley': ('movePulley', ('elevator_pulley/rope', 'elevator_pulley/pulley_magnet')),
    'steam_engine': ('steam', ('steam_engine/piston', 'steam_engine/linkage', 'steam_engine/shaft_connector')),
    'spout': ('spout', ('spout/top', 'spout/middle', 'spout/bottom')),
    'mechanical_saw': ('saw', ('mechanical_saw/blade_horizontal_inactive',)),
    'mechanical_harvester': ('harvester', ('mechanical_harvester/blade',)),
    'analog_lever': ('lever', ('analog_lever/handle', 'analog_lever/indicator')),
    'encased_fan': ('fan', ('encased_fan/propeller',)),
    'package_frogport': ('frogport', tuple('package_frogport/' + part for part in ('body', 'head', 'head_goggles', 'tongue'))),
    'mechanical_arm': ('arm', tuple('mechanical_arm/' + part for part in
                                  ('base', 'lower_body', 'upper_body', 'claw_base', 'claw_base_goggles',
                                   'upper_claw_grip', 'lower_claw_grip'))),
}


def kinetic_axis(properties, facing):
    axis = axis_of(facing)
    if 'axis' in properties:
        return properties['axis']
    if 'axis_along_first' in properties:
        axes = [other for other in 'xyz' if other != axis]
        return axes[properties['axis_along_first'] != 'true']
    return axis


def tint_for_state(name, properties):
    if name == 'minecraft:redstone_wire':
        power = int(properties.get('power', '0')) / 15
        return (int(255 * (power * .6 + (.4 if power else .3))), int(255 * max(0, power * power * .7 - .5)), 0)
    color = tint_for(name)
    return None if color == (255, 255, 255) else color


class Models:
    def __init__(self, assets, ignored, block_entities):
        self.assets = assets
        self.ignored = ignored
        self.block_entities = block_entities
        self.values = []

    def resolve(self, state, connected=(), fittings=(), fluid=(), features=()):
        return self.index(state.name, tuple(sorted(state.props.items())), connected, fittings, fluid, features)

    @lru_cache(maxsize=None)
    def properties(self, name):
        values = {}
        definition = self.assets.blockstate(name)
        for variant in definition.get('variants', {}):
            for condition in variant.split(','):
                if '=' not in condition:
                    continue
                key, options = condition.split('=', 1)
                values.setdefault(key, set()).update(options.split('|'))
        for part in definition.get('multipart', []):
            for key, options in part.get('when', {}).items():
                if isinstance(options, (str, bool)):
                    values.setdefault(key, set()).update(str(options).lower().split('|'))
        direction_order = ('down', 'up', 'north', 'south', 'west', 'east')
        ordered = {}
        for key, options in values.items():
            if options <= set(direction_order):
                ordered[key] = tuple(d for d in direction_order if d in options)
            elif all(option.isdecimal() for option in options):
                ordered[key] = tuple(sorted(options, key=int))
            else:
                ordered[key] = tuple(sorted(options))
        if name == 'minecraft:redstone_wire':
            ordered['power'] = tuple(str(value) for value in range(16))
        return ordered

    @lru_cache(maxsize=None)
    def index(self, name, fields, connected=(), fittings=(), fluid=(), features=()):
        if name in self.ignored:
            return None
        properties = dict(fields)
        block = name.removeprefix('create:')
        facing = properties.get('facing', 'up')
        rotation = ROTATIONS.get(facing, (0, 0))
        if name in ('minecraft:chest', 'minecraft:trapped_chest'):
            return self.store({'item': name, 'body': [self.chest(properties.get('type', 'single'), facing, name)],
                               'spin': [], 'dial': [], 'axis': ''})
        if name == 'create:belt':
            return self.store(self.belt(properties, dict(features)))
        if name in LIQUIDS:
            mesh = self.assets.fluid(name, int(properties.get('level', '0')), *fluid)
            if mesh is not None:
                return self.store({'item': name, 'body': [mesh], 'spin': [], 'dial': [], 'axis': ''})
        try:
            model = self.assets.parts(name, properties, tint_for_state(name, properties), connected)
        except (ValueError, KeyError):
            model = {'body': [], 'spin': [], 'dial': [], 'axis': ''}
            for variant in preview_models(self.assets, name, properties):
                try:
                    model['body'].append(self.assets.variant_mesh(variant, tint_for_state(name, properties), connected))
                except (ValueError, KeyError):
                    continue
            if connected and not model['body'] and name in TANKS:
                # A tank cell surrounded by its controller's other cells may have no exposed faces.
                return self.store({**model, 'item': name})
        model['item'] = name
        if not name.startswith('create:'):
            return self.store(model) if model['body'] else None
        model['body'].extend(self.part('fluid_pipe/' + part, (0, 0)) for part in fittings)
        axis = kinetic_axis(properties, facing)
        if block in MOVING_MODELS:
            model['spin'].extend(self.part(path, PART_FACING[facing] if block in ('mechanical_pump', 'mechanical_drill') else rotation)
                                 for path in MOVING_MODELS[block])
            if block == 'mechanical_drill':
                model['spin'].append(self.part('shaft_half', PART_FACING[OPPOSITE[facing]]))
            model['axis'] = 'y' if block == 'millstone' else axis
        if block in SHAFT_BLOCKS:
            if block == 'mechanical_saw' and facing not in ('up', 'down'):
                axis = axis_of(facing)
            model['axis'] = axis
            if not model['spin']:
                model['spin'].append(self.part('shaft', (0, 0) if axis == 'y' else (90, 90 if axis == 'x' else 0)))
        if block in ('creative_motor', 'mechanical_bearing', 'windmill_bearing', 'clockwork_bearing'):
            shaft_face = facing if block == 'creative_motor' else OPPOSITE[facing]
            model['axis'] = axis_of(shaft_face)
            model['spin'].append(self.part('shaft_half', PART_FACING[shaft_face]))
        if block == 'mechanical_crafter':
            model['axis'] = axis_of(facing)
            model['spin'].append(self.part('cogwheel_shaftless', (-90, -90 if model['axis'] == 'x' else 0)))
            pointing = {'up': 0, 'right': 90, 'down': 180, 'left': 270}.get(properties.get('pointing'), 0)
            angles = (-pointing, -HORIZONTAL_ANGLES.get(facing, 0) - 90)
            front = ('belt', 'belt_animated') if dict(features).get('target') else ('arrow',)
            model['body'].extend(self.part('mechanical_crafter/' + part, angles) for part in front)
            model['actor'] = {'type': 'crafter', 'meshes': [self.part('mechanical_crafter/lid', angles)],
                              'direction': DIRECTIONS[facing], 'angle': HORIZONTAL_ANGLES.get(facing, 0)}
        if block == 'chain_conveyor':
            model['body'].append(self.part('chain_conveyor/wheel', (0, 0)))
            model['axis'] = 'y'
            model['spin'].append(self.part('chain_conveyor/shaft', (0, 0)))
            model['actor'] = {'type': 'chain', 'meshes': [self.part('chain_conveyor/guard', (0, 0)), self.assets.chain()]}
        if block == 'mechanical_arm':
            model['axis'] = 'y'
            model['spin'].append(self.part('mechanical_arm/cog', (0, 0)))
        if block in ('gearbox', 'clutch', 'gearshift'):
            faces = [d for d in DIRECTIONS if (axis_of(d) != axis) == (block == 'gearbox')]
            model['rotors'] = [{'mesh': self.part('shaft_half', PART_FACING[d]), 'axis': axis_of(d),
                               'direction': DIRECTIONS[d]} for d in faces]
            model['powered'] = properties.get('powered') == 'true'
        if block in ('encased_fan', 'hand_crank'):
            model['axis'] = axis_of(facing)
            model['spin'].append(self.part('shaft_half', PART_FACING[OPPOSITE[facing] if block == 'encased_fan' else facing]))
            if block == 'hand_crank':
                model['spin'].append(self.part('hand_crank/handle', PART_FACING[OPPOSITE[facing]]))
        if block in ('water_wheel', 'large_water_wheel'):
            if block == 'water_wheel':
                path, angles = 'water_wheel/wheel', ROTATIONS[facing]
            else:
                path = 'large_water_wheel/block' + ('_extension' if properties.get('extension') == 'true' else '')
                angles = ROTATIONS[{'x': 'east', 'y': 'up', 'z': 'south'}[axis]]
                model['body'] = []
            material = dict(features).get('wheelMaterial', 'minecraft:oak_planks')
            model['spin'].append(self.assets.model('create:block/' + path, *angles, textures=self.wood_textures(material)))
            model['axis'] = axis
        if block == 'crushing_wheel':
            model['spin'].extend(model['body'])
            model['body'] = []
            model['axis'] = axis
        if block in ACTORS:
            kind, parts = ACTORS[block]
            if kind == 'saw' and facing not in ('up', 'down'):
                parts = ('mechanical_saw/blade_vertical_inactive',)
            if kind in ('moveDeployer', 'steam', 'saw'):
                rotation = PART_FACING[facing]
            if kind == 'rotateBearing':
                rotation = ROTATIONS[facing]
            if kind == 'fan':
                rotation = PART_FACING[OPPOSITE[facing]]
            if kind == 'harvester':
                rotation = (0, -HORIZONTAL_ANGLES.get(facing, 0))
            if kind in ('press', 'mixer', 'movePulley', 'spout'):
                rotation = (0, 0)
            model.update(actor={'type': kind, 'meshes': [self.part(path, rotation, (0, 0, 0) if kind == 'arm' else None) for path in parts],
                                'axis': axis, 'direction': DIRECTIONS.get(facing, DIRECTIONS['up'])})
            if kind == 'arm':
                model['actor']['ceiling'] = properties.get('ceiling') == 'true'
            if kind == 'harvester':
                model['actor']['angle'] = -rotation[1]
        if block in ('packager', 'repackager'):
            yaw = HORIZONTAL_ANGLES.get(facing, 0)
            model['actor'] = {'type': 'packager', 'direction': DIRECTIONS[facing],
                              'meshes': [self.part('packager/hatch_' + kind, (0, yaw)) for kind in ('closed', 'open')]
                              + [self.part(block + '/tray', (0, yaw))]}
        if block == 'blaze_burner' and properties.get('blaze') not in ('none', None):
            head = {'smouldering': 'inert', 'fading': 'idle', 'kindled': 'active', 'seething': 'super'}.get(properties['blaze'], 'idle')
            model['body'].append(self.part('blaze_burner/blaze/' + head, (0, rotation[1])))
        if not model['body']:
            dynamic = {'factory_gauge': 'factory_gauge/panel', 'nixie_tubes': 'nixie_tube/block',
                       'copycat_panel': 'copycat_base/panel', 'copycat_step': 'copycat_base/step',
                       'steam_whistle_extension': 'steam_whistle/extension/small_single',
                       'sail': 'white_sail', 'dyed_sails': 'white_sail', 'dyed_valve_handles': 'valve_handle'}
            if block in dynamic:
                model['body'].append(self.part(dynamic[block], (0, rotation[1])))
        for key in ('body', 'spin'):
            model[key] = [mesh for mesh in model[key] if mesh is not None]
        if any(model[key] for key in ('body', 'spin', 'dial')) or model.get('actor'):
            return self.store(model)
        return None

    def store(self, value):
        self.values.append(value)
        return len(self.values) - 1

    def part(self, name, rotation, origin=None):
        try:
            return self.assets.model('create:block/' + name, *rotation, origin=origin)
        except (ValueError, KeyError):
            return None

    def fluid_model(self, name):
        return self.assets.fluid(name, -1)

    @lru_cache(maxsize=None)
    def wood_textures(self, material):
        namespace, name = material.split(':', 1)
        if not name.endswith('_planks'):
            return ()
        wood = name.removesuffix('_planks')
        log = next((f'{namespace}:block/{wood}_{kind}' for kind in ('log', 'stem', 'block')
                    if self.assets.renderer.texture(f'{namespace}:block/{wood}_{kind}') is not None), 'minecraft:block/oak_log')
        replacements = (('block/oak_planks', f'{namespace}:block/{name}'), ('block/oak_log', log),
                        ('block/oak_log_top', log + '_top'))
        return tuple((src, target) for src, target in replacements if self.assets.renderer.texture(target) is not None)

    @lru_cache(maxsize=None)
    def item_mesh(self, name):
        if not isinstance(name, str) or ':' not in name:
            return None
        namespace, local = name.split(':', 1)
        try:
            return self.assets.model(f'{namespace}:item/{local}')
        except (ValueError, KeyError):
            return None

    @lru_cache(maxsize=None)
    def item_tag(self, name):
        payload = self.assets.read(f'data/create/tags/item/{name}.json')
        return {entry if isinstance(entry, str) else entry.get('id') for entry in
                (json.loads(payload).get('values', []) if payload else [])}

    def item_upright(self, name):
        return name not in self.item_tag('not_upright_on_belt') and (
            name.endswith('_bucket') or name == 'minecraft:bucket' or name in self.item_tag('upright_on_belt'))

    def belt(self, properties, features):
        facing = properties.get('facing', 'north')
        slope = properties.get('slope', 'horizontal')
        part = properties.get('part', 'middle')
        diagonal = slope in ('upward', 'downward')
        if slope == 'downward' or (slope == 'vertical' and facing in ('south', 'east')):
            part = {'start': 'end', 'end': 'start'}.get(part, part)
        if part not in ('start', 'end'):
            part = 'middle'
        yaw = HORIZONTAL_ANGLES.get(facing, 0) + (180 if slope == 'upward' else 270 if slope == 'sideways' else 0)
        pitch = 90 if slope in ('sideways', 'vertical') else 0
        roll = 90 if slope == 'sideways' else 0
        names = ('diagonal_' + part,) if diagonal else (part, part + '_bottom')
        axis = 'y' if slope == 'sideways' else 'x' if facing in ('north', 'south') else 'z'
        spin = []
        if properties.get('part') in ('start', 'end', 'pulley'):
            spin.append(self.part('belt_pulley', (-180 if axis == 'y' else -90, -90 if axis == 'x' else 0)))
        color = features.get('Dye', '').lower()
        suffix = '_diagonal' if diagonal else ''
        belt_texture = f'create:block/belt/{color}{suffix}_scroll' if color else f'create:block/belt{suffix}_scroll'
        if self.assets.renderer.texture(belt_texture) is None:
            belt_texture = f'create:block/belt{suffix}_scroll'
        meshes = []
        for name in names:
            texture = 'belt_diagonal' if diagonal else 'belt_offset' if name.endswith('_bottom') else 'belt'
            meshes.append(self.assets.model('create:block/belt/' + name, -pitch, -yaw, z=-roll,
                                           textures=((f'create:block/{texture}', belt_texture),), scroll=True))
        body = []
        casing = features.get('Casing', 'BRASS').lower()
        if properties.get('casing') == 'true':
            replacements = (('create:block/belt/brass_belt_casing', 'create:block/belt/andesite_belt_casing'),) if casing == 'andesite' else ()
            try:
                variant = self.assets.variant('create:belt', {'waterlogged': 'false', **properties})
                body.append(self.assets.model(variant['model'], variant.get('x', 0), variant.get('y', 0), textures=replacements))
            except ValueError:
                pass
            if features.get('Covered'):
                body.append(self.part(f'belt_cover/{"andesite" if casing == "andesite" else "brass"}_belt_cover_{axis_of(facing)}', (0, 0)))
        along_x = axis_of(facing) == 'x'
        positive = facing in ('east', 'south')
        flip_scroll = diagonal and ((slope == 'downward') != along_x) or not diagonal and slope != 'sideways' and along_x
        flip_scroll = flip_scroll or slope == 'sideways' and not positive
        scroll_sign = (1 if positive else -1) * (-1 if flip_scroll else 1)
        return {'item': 'create:belt', 'body': [mesh for mesh in body if mesh is not None],
                'spin': [mesh for mesh in spin if mesh is not None], 'dial': [], 'axis': axis,
                'facing': DIRECTIONS[facing], 'slope': slope, 'beltPart': properties.get('part'),
                'actor': {'type': 'belt', 'meshes': meshes, 'scrollSign': scroll_sign, 'scrollScale': .375 if diagonal else .5}}

    @lru_cache(maxsize=None)
    def chest(self, layout, facing, item):
        kind = 'trapped' if item == 'minecraft:trapped_chest' else 'normal'
        texture = 'minecraft:entity/chest/' + kind + ('_' + layout if layout in ('left', 'right') else '')
        start = 0 if layout == 'left' else 1
        width = 15 if layout in ('left', 'right') else 14
        boxes = [((start, 0, 1), (width, 10, 14), (0, 19), (0, 0, 0), (0, 0, 0)),
                 ((start, 9, 1), (width, 5, 14), (0, 0), (0, 0, 0), (0, 0, 0)),
                 (((0 if layout == 'left' else 15 if layout == 'right' else 7), 7, 15),
                  (1 if width == 15 else 2, 4, 1), (0, 0), (0, 0, 0), (0, 0, 0))]
        return self.assets.cuboids(texture, tuple(boxes), -PART_FACING.get(facing, (0, 0))[1])

    @lru_cache(maxsize=None)
    def entity(self, kind):
        if kind == 'minecart':
            boxes = tuple((corner, size, uv, pivot, angles) for corner, size, uv, pivot, angles in (
                ((-10, -8, -1), (20, 16, 2), (0, 10), (0, 4, 0), (90, 0, 0)),
                ((-8, -9, -1), (16, 8, 2), (0, 0), (-9, 4, 0), (0, 270, 0)),
                ((-8, -9, -1), (16, 8, 2), (0, 0), (9, 4, 0), (0, 90, 0)),
                ((-8, -9, -1), (16, 8, 2), (0, 0), (0, 4, -7), (0, 180, 0)),
                ((-8, -9, -1), (16, 8, 2), (0, 0), (0, 4, 7), (0, 0, 0))))
            return [self.assets.cuboids('minecraft:entity/minecart', boxes, origin=(0, 4, 0), invert_y=True)]
        if kind == 'parrot':
            texture = 'minecraft:entity/parrot/parrot_yellow_blue'
            body = (((-1.5, 0, -1.5), (3, 6, 3), (2, 8), (0, 16.5, -3), (28, 0, 0)),
                    ((-1.5, -1, -1), (3, 4, 1), (22, 1), (0, 21.07, 1.16), (60, 0, 0)),
                    ((-1, -1.5, -1), (2, 3, 2), (2, 2), (0, 15.69, -2.76), (0, 0, 0)),
                    ((-1, -.5, -2), (2, 1, 4), (10, 0), (0, 13.69, -3.76), (0, 0, 0)),
                    ((-.5, -1, -.5), (1, 2, 1), (11, 7), (0, 15.19, -4.26), (0, 0, 0)),
                    ((-.5, 0, -.5), (1, 2, 1), (16, 7), (0, 13.94, -5.21), (0, 0, 0)),
                    ((0, -4, -2), (0, 5, 4), (2, 18), (0, 13.54, -2.61), (0, 0, 0)),
                    ((-.5, 0, -.5), (1, 2, 1), (14, 18), (1, 22, -1.05), (0, 0, 0)),
                    ((-.5, 0, -.5), (1, 2, 1), (14, 18), (-1, 22, -1.05), (0, 0, 0)))
            wings = [(((-.5, 0, -1.5), (1, 5, 3), (19, 8), (0, 0, 0), (0, 0, 0)),)] * 2
            return [self.assets.cuboids(texture, body, origin=(0, 24, 0), invert_y=True),
                    *[self.assets.cuboids(texture, wing, origin=(0, 0, 0), invert_y=True) for wing in wings]]
        if kind == 'blaze':
            head = (((-4, -4, -4), (8, 8, 8), (0, 0), (0, 0, 0), (0, 0, 0)),)
            rod = (((-1, -4, -1), (2, 8, 2), (0, 16), (0, 0, 0), (0, 0, 0)),)
            return [self.assets.cuboids('minecraft:entity/blaze', box, origin=(0, 0, 0), invert_y=True) for box in (head, rod)]
        return None


def package_visual(models, item):
    if not isinstance(item, str):
        return None
    mesh = models.item_mesh(item)
    if mesh is None:
        return None
    size = re.search(r'_(\d+x\d+)$', item)
    size = size[1] if size else '12x10'
    rigging = models.item_mesh('create:package/rigging_' + size)
    hook = {'12x12': 23, '10x12': 22, '10x8': 18, '12x10': 21}.get(size, 21) / 16
    return {'mesh': mesh, 'rigging': rigging, 'hook': hook}


def arm_points(points, pos, world):
    heights = {'belt': 13 / 16, 'depot': 14 / 16, 'chute': 1, 'basin': 1, 'jukebox': 1}
    result = {'take': [], 'deposit': []}
    for point in points:
        relative = nbt_position(point.get('Pos'))
        if relative is None:
            continue
        kind = point.get('Type', '').split(':')[-1]
        target = world.get(offset(pos, relative), State('', {}))
        center = offset(relative, (0, heights.get(kind, .5) - .5, 0))
        facing = 'down'
        if kind in ('funnel', 'mechanical_crafter', 'deployer'):
            facing = OPPOSITE.get(target.props.get('facing', 'up'), 'down')
            center = offset(center, DIRECTIONS[facing], {'funnel': .15, 'mechanical_crafter': .5, 'deployer': .65}[kind])
        result.get(point.get('Mode', '').lower(), []).append({'point': center, 'face': DIRECTIONS[facing]})
    return result


def block_visual_data(state, data, pos, world, models):
    if state.name == 'create:mechanical_crafter':
        return {'Covered': data.get('Cover', False)}
    if state.name == 'create:mechanical_arm':
        return {'armPoints': arm_points(data.get('InteractionPoints', []), pos, world), 'Goggles': data.get('Goggles', False)}
    if state.name == 'create:package_frogport':
        target = data.get('Target', {})
        visual = {'PlacedYaw': data.get('PlacedYaw', 0), 'portAddress': data.get('AddressFilter', ''),
                  'receive': data.get('AcceptsPackages', True), 'Goggles': data.get('Goggles', False)}
        if (relative := nbt_position(target.get('relative_pos'))) is not None:
            visual['portTarget'] = {'pos': offset(pos, relative), 'connection': nbt_position(target.get('connection')),
                                    'position': target.get('chain_pos', 0), 'flipped': target.get('flipped', False)}
        return visual
    if state.name == 'create:chain_conveyor':
        packages = []
        groups = [*data.get('TravellingPackages', []), {'Packages': data.get('LoopingPackages', [])}]
        for group in groups:
            for box in group.get('Packages', []):
                item = box.get('Item', {})
                if visual := package_visual(models, item.get('id')):
                    packages.append({**visual, 'position': box.get('Position', 0), 'connection': nbt_position(group.get('Target')),
                                     'address': item.get('components', {}).get('create:package_address', '')})
        return {'chainLinks': [p for value in data.get('Connections', []) if (p := nbt_position(value))], 'chainPackages': packages}
    return {}


def convert(entry, program, world, models, translations, ponder):
    if 'entry' in entry:
        owner, method = entry['entry']
    else:
        source, line = entry['source'].split('#L')
        file = ponder / source.split('/ponder/')[-1]
        owner = program.paths[file.resolve()]
        method = re.search(r'\bvoid\s+(\w+)\s*\(', file.read_text().splitlines()[int(line) - 1])[1]
    runtime = Runtime(world, models)
    Java(program, owner, runtime).method(method, [runtime, Helper(world['size'])])
    appearance = WorldModels(models, runtime.original, runtime.nbt)
    cells = sorted(runtime.original.keys() | runtime.blocks.keys())
    index = {pos: i for i, pos in enumerate(cells)}
    blocks = []
    for p in cells:
        state = runtime.original.get(p, State('minecraft:air', {}))
        model = appearance.model(p)
        if model is None and state.name not in models.ignored:
            runtime.missing.add('model.' + state.name)
        data = runtime.nbt.get(p, {})
        block = {'pos': p, 'model': model, 'speed': data.get('Speed', 0)}
        visual = block_visual_data(state, data, p, runtime.original, models)
        if visual:
            block['data'] = visual
        if p in appearance.sources:
            block['input'] = appearance.sources[p]
        tank = data.get('TankContent', {})
        if state.name in TANKS and data.get('Window') and tank.get('Amount', 0):
            block['fluid'] = tank_fluid(models, data, tank.get('FluidName', 'minecraft:water'), tank['Amount'])
        if state.name == 'create:glass_fluid_pipe':
            flow = next((data[d]['Flow']['FluidName'] for d in DIRECTIONS if 'FluidName' in data.get(d, {}).get('Flow', {})), None)
            if flow:
                axis = state.props.get('axis', 'y')
                block['fluid'] = {'mesh': models.fluid_model(flow), 'dimensions': [1 if a == axis else .22 for a in 'xyz'],
                                  'center': [0, 0, 0]}
        blocks.append(block)
    controls = {'rightClick': 'Right-click', 'leftClick': 'Left-click', 'scroll': 'Scroll'}
    actions = []
    fluid_amounts = {p: (block.get('TankContent') or {}).get('Amount', 0) for p, block in runtime.nbt.items()}
    for op in runtime.actions:
        if op['op'] == 'crafterLink':
            for pos in sorted(appearance.toggle_crafters(op['pos'], op['other'])):
                actions.append({'op': 'block', 'tick': op['tick'], 'pos': pos, 'model': appearance.model(pos)})
            continue
        if 'cells' in op:
            op['cells'] = [index[p] for p in op['cells'] if p in index]
            if not op['cells']:
                continue
        if op['op'] == 'block':
            state = op.pop('state')
            pos = op['pos']
            affected = {neighbor: appearance.model(neighbor) for dx, dy, dz in NEIGHBORS
                        if (neighbor := (pos[0] + dx, pos[1] + dy, pos[2] + dz)) != pos and appearance.contextual(neighbor)}
            appearance.states[pos] = state
            op['model'] = appearance.model(pos)
            for neighbor, old in affected.items():
                updated = appearance.model(neighbor)
                if updated != old:
                    actions.append({'op': 'block', 'tick': op['tick'], 'pos': neighbor, 'model': updated})
            if op['model'] is None and state.name not in models.ignored:
                runtime.missing.add('model.' + state.name)
        if op['op'] == 'control':
            item = op.get('item')
            if not isinstance(item, str) or item == 'minecraft:air':
                op.pop('item', None)
                item = None
            op['text'] = ' / '.join(label for flag, label in controls.items() if op.get(flag)) or 'Use'
            if op.get('whileSneaking'):
                op['text'] = 'Sneak + ' + op['text'].lower()
            if item:
                translation = item.replace(':', '.')
                op['text'] += ' · ' + (translations.get('item.' + translation) or translations.get('block.' + translation) or
                                       item.rsplit(':', 1)[-1].replace('_', ' ').title())
        if op['op'] == 'text' and op.get('shared'):
            key = str(op.pop('shared'))
            op['text'] = translations.get('create.ponder.shared.' + key, translations.get('ponder.shared.' + key, key))
        if op['op'] == 'blockData':
            data = op['data']
            kind = appearance.states.get(op['pos'], State('', {})).name
            if ('wheelMaterial' in data or (kind == 'create:belt' and any(key in data for key in ('Casing', 'Covered', 'Dye')))):
                appearance.model_data.setdefault(op['pos'], {}).update(data)
                actions.append({'op': 'block', 'tick': op['tick'], 'pos': op['pos'], 'model': appearance.model(op['pos'])})
            if 'amount' in data:
                p = op['pos']
                item = data.pop('fluid', 'minecraft:water').replace('flowing_', '')
                change = data.pop('amount')
                current = fluid_amounts.get(p, 0)
                operation = data.pop('fluidOperation')
                amount = max(0, current + change if operation in ('fill', 'drain') else change)
                fluid_amounts[p] = amount
                original = runtime.nbt.get(p, {})
                width = original.get('Size', 1)
                kind = runtime.original.get(p, State('minecraft:air', {})).name
                if kind in TANKS and original.get('Window'):
                    data['fluid'] = tank_fluid(models, original, item, amount)
                elif kind in ('create:basin', 'create:item_drain'):
                    data['fluid'] = {'mesh': models.fluid_model(item), 'height': min(amount / 1000, 1) * .38, 'width': width}
            data_fields = {'AnimatedSpeed', 'Running', 'RunningTicks', 'Offset', 'ProcessingTicks', 'fluid',
                           'filter', 'displayItem', 'displayText', 'displayColor', 'signal', 'stationFlag', 'controls',
                           'heldBox', 'previouslyUnwrapped', 'animationTicks', 'animationInward', 'Casing', 'Covered', 'Dye',
                           'armInstruction', 'frogAnimation', 'chainTransfer', 'chainLink', 'Goggles', 'wheelMaterial'}
            if 'armInstruction' in data:
                instruction = data['armInstruction']
                item = models.assets.item(instruction.pop('item'))
                instruction['held'] = list(item) if item is not None else None
            if 'frogAnimation' in data:
                animation = data['frogAnimation']
                animation['package'] = package_visual(models, animation.pop('item'))
            if isinstance(data.get('displayItem'), str):
                display = models.assets.item(data['displayItem'])
                data['displayItem'] = list(display) if display is not None else None
            if kind == 'create:mechanical_crafter' and 'Cover' in data:
                data['Covered'] = data.pop('Cover')
            for field in ('heldBox', 'previouslyUnwrapped'):
                if field in data and isinstance(data[field], str):
                    data[field] = models.item_mesh(data[field])
            runtime.missing.update('blockData.' + field for field in data if field not in data_fields)
        if op['op'] == 'sprite':
            if isinstance(op.get('item'), str):
                item = models.assets.item(op['item'])
                if item is not None:
                    mesh, flat = item
                    op.update(meshes=[mesh], flat=flat, upright=models.item_upright(op['item']), package='_package' in op['item'])
            elif not isinstance(op.get('item'), str):
                op.pop('item', None)
                op['meshes'] = models.entity(op['group'])
                if not op['meshes']:
                    runtime.missing.add('entity.' + op['group'])
                    continue
                if op.pop('wrench', False):
                    item = models.assets.item('create:wrench')
                    if item is not None:
                        op['gear'] = item[0]
        if op['op'] == 'editSprite' and isinstance(op.get('item'), str):
            item = models.assets.item(op['item'])
            op.update(meshes=[item[0]] if item else None, flat=bool(item and item[1]),
                      upright=models.item_upright(op['item']), package='_package' in op['item'])
        try:
            json.dumps(op, allow_nan=False)
        except (ValueError, TypeError):
            runtime.missing.add('data.' + op['op'])
            continue
        actions.append(op)
    if world.get('entities'):
        runtime.missing.add('entity.schematic')
    duration = max(runtime.tick, *(op['tick'] + op.get('duration', 0) + 10 for op in actions))
    keyframes = sorted({frame for frame in runtime.keyframes if runtime.finish is None or frame <= runtime.finish})
    return {'id': entry['id'], 'title': entry['title'], 'base': runtime.base, 'config': runtime.config,
            'duration': duration, 'blocks': blocks, 'keyframes': keyframes, 'actions': actions}, sorted(runtime.missing)


def tank_fluid(models, data, name, amount):
    width, height = data.get('Size', 1), data.get('Height', 1)
    fraction = min(amount / (8000 * width ** 2 * height), 1)
    fill = max(0, height - 9 / 16) * fraction
    return {'mesh': models.fluid_model(name), 'dimensions': [width - 9 / 64, fill, width - 9 / 64],
            'center': [(width - 1) / 2, fill / 2 - 3 / 16, (width - 1) / 2]}


def write(root, base, out, source_entries, assets, ignored, translations, packs, block_entities):
    if not source_entries:
        return {}
    ponder = root / 'src/main/java/com/simibubi/create/infrastructure/ponder'
    source = Source([ponder / 'scenes', *packs['sources']], packs['registries'])
    motion = out / 'motion'
    motion.mkdir(exist_ok=True, parents=True)
    models = Models(assets, ignored, block_entities)
    info = {}
    worlds = {}
    for entry in source_entries:
        path = entry['path']
        if path not in worlds:
            worlds[path] = load(schematic(base, path))
        try:
            scene, missing = convert(entry, source, worlds[path], models, translations, ponder)
            filename = entry['id'].replace(':', '---').replace('/', '--') + '.json'
            (motion / filename).write_text(json.dumps(scene, ensure_ascii=False, separators=(',', ':')) + '\n')
        except (AttributeError, KeyError, ValueError, TypeError) as error:
            raise ValueError(f'{entry["id"]}: {error}') from error
        info[entry['id']] = {'file': filename, 'limitations': missing}
    assets.atlas(motion / 'textures.png')
    (motion / 'models.json').write_text(json.dumps({'format': 1, 'meshes': assets.meshes, 'models': models.values, 'materials': assets.materials},
                                                   separators=(',', ':')) + '\n')
    print(f'Exported {len(info)} browser timelines; {sum(not entry["limitations"] for entry in info.values())} have no missing operations or models')
    return info
