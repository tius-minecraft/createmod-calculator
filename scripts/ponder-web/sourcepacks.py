"""Read additional Ponder registrations and resource roots for the shared exporter."""
import json
from pathlib import Path
import re


RESOURCE = re.compile(r'([a-z0-9_.-]+):([a-z0-9_./-]+)\Z')
ENTRY = re.compile(r'([\w.]+)::(\w+)\Z')


def resource(value, namespace):
    value = value if ':' in value else namespace + ':' + value
    match = RESOURCE.fullmatch(value)
    if not match or any(segment in ('', '.', '..') for segment in match[2].split('/')):
        raise ValueError(f'Invalid resource location {value!r}')
    return value


def load_manifests(paths):
    scenes, components, categories = {}, {}, []
    sources, resources, registries = [], [], {}
    for path in paths:
        data = json.loads(path.read_text())
        namespace = data['namespace']
        label = data.get('label', namespace)
        if not re.fullmatch(r'[a-z0-9_.-]+', namespace):
            raise ValueError(f'Invalid namespace {namespace!r} in {path}')
        sources.extend(path.parent / root for root in data['sources'])
        resources.extend(path.parent / root for root in data['resources'])
        for name, registry in data.get('registries', {}).items():
            if name in registries and registries[name] != registry:
                raise ValueError(f'Conflicting namespace for {name!r} in {path}')
            registries[name] = registry
        members = set()
        for scene in data['scenes']:
            identifier = resource(scene['id'], namespace)
            if identifier in scenes:
                raise ValueError(f'Duplicate Ponder scene {identifier!r}')
            entry = ENTRY.fullmatch(scene['entry'])
            if not entry:
                raise ValueError(f'Invalid Java entry point {scene["entry"]!r} in {path}')
            items = [resource(item, namespace) for item in scene['items']]
            if not items:
                raise ValueError(f'No registered items for {identifier!r}')
            scenes[identifier] = {'id': identifier, 'path': resource(scene['structure'], namespace), 'title': scene['title'],
                                  'notes': [], 'source': scene.get('source'), 'entry': entry.groups()}
            for item in items:
                component = item.removeprefix('create:')
                components.setdefault(component, []).append(identifier)
                members.add(component)
        categories.append({'id': namespace, 'name': label, 'components': sorted(members)})
    return {'scenes': scenes, 'components': components, 'categories': categories, 'sources': sources,
            'resources': resources, 'registries': registries}


def schematic(roots, path):
    namespace, local = path.split(':', 1) if ':' in path else ('create', path)
    relative = Path('assets') / namespace / 'ponder' / (local + '.nbt')
    for root in roots:
        candidate = root / relative
        if candidate.is_file():
            return candidate
    raise FileNotFoundError(f'No Ponder schematic at {relative}')
