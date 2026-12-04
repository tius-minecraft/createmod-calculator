#!/usr/bin/env python3
"""Record commands emitted by the original Ponder renderers in an isolated client."""
import argparse
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
MINECRAFT = '1.21.1'
DEFAULT_NEOFORGE = '21.1.248'


def profile(installation, version):
    return json.loads((installation / 'versions' / version / f'{version}.json').read_text())


def enabled(entry):
    if 'rules' not in entry:
        return True
    accept = False
    for rule in entry['rules']:
        if rule.get('features'):
            continue
        operating_system = rule.get('os', {})
        if operating_system.get('name', 'linux') != 'linux':
            continue
        if operating_system.get('arch', platform.machine()) != platform.machine():
            continue
        accept = rule['action'] == 'allow'
    return accept


def libraries(installation, neo, vanilla):
    selected = {}
    for version in (neo, vanilla):
        for library in version['libraries']:
            if enabled(library):
                group, name, _version, *classifier = library['name'].split(':')
                filename = library['downloads']['artifact']['path']
                selected.setdefault((group, name, *classifier), installation / 'libraries' / filename)
    missing = [path for path in selected.values() if not path.is_file()]
    if missing:
        raise SystemExit(f'Incomplete Minecraft/NeoForge installation. Missing {missing[0]}')
    return list(selected.values())


def compile_mod(installation, dependencies, mods, root, neoforge):
    nested = root / 'nested'
    nested.mkdir()
    jars = []
    for mod in mods:
        with ZipFile(mod) as archive:
            for name in archive.namelist():
                if name.startswith('META-INF/jarjar/') and name.endswith('.jar'):
                    target = nested / f'{len(jars)}-{Path(name).name}'
                    target.write_bytes(archive.read(name))
                    jars.append(target)
    client = next((installation / 'libraries/net/minecraft/client').glob('*/*-srg.jar'), None)
    if client is None:
        raise SystemExit('The installed NeoForge client JAR could not be found.')
    classes = root / 'classes'
    classes.mkdir()
    universal = installation / 'libraries/net/neoforged/neoforge' / neoforge
    classpath = os.pathsep.join(map(str, [client, *universal.glob('*-universal.jar'), *dependencies, *mods, *jars]))
    subprocess.run(['java', '-m', 'jdk.compiler/com.sun.tools.javac.Main', '-proc:none',
                    '-classpath', classpath, '-d', classes, *sorted((ROOT / 'java').rglob('*.java'))], check=True)
    target = root / 'ponder-capture.jar'
    with ZipFile(target, 'w') as archive:
        for directory in (classes, ROOT / 'resources'):
            for file in sorted(directory.rglob('*')):
                if file.is_file():
                    archive.write(file, file.relative_to(directory))
        archive.write(ROOT.parent / 'ponder/generator.nbt', 'assets/farm_capture/ponder/generator.nbt')
    return target


def arguments(version, key, values):
    for argument in version['arguments'][key]:
        if isinstance(argument, dict):
            if not enabled(argument):
                continue
            argument = argument['value']
        for token in argument if isinstance(argument, list) else [argument]:
            yield re.sub(r'\$\{([^}]+)\}', lambda match: str(values[match[1]]), token)


def run_client(installation, directory, mods, output, xvfb, scene, namespaces, farms, neoforge):
    vanilla = profile(installation, MINECRAFT)
    version_name = 'neoforge-' + neoforge
    neo = profile(installation, version_name)
    dependencies = libraries(installation, neo, vanilla)
    capture = compile_mod(installation, dependencies, mods, directory, neoforge)
    game = directory / 'game'
    (game / 'mods').mkdir(parents=True)
    for index, mod in enumerate([*mods, capture]):
        (game / 'mods' / f'{index}-{mod.name}').symlink_to(mod)
    (game / 'options.txt').write_text('renderDistance:2\nsimulationDistance:5\n'
                                     'enableVsync:false\nsoundCategory_master:0.0\n')
    natives = directory / 'natives'
    natives.mkdir()
    for artifact in dependencies:
        if '-natives-linux' in artifact.name:
            with ZipFile(artifact) as archive:
                for name in archive.namelist():
                    if '/' not in name and name.endswith('.so'):
                        (natives / name).write_bytes(archive.read(name))
    values = dict(library_directory=installation / 'libraries', classpath_separator=os.pathsep,
                  classpath=os.pathsep.join(map(str, dependencies)), natives_directory=natives,
                  launcher_name='PonderCapture', launcher_version='1', auth_player_name='Ponder',
                  version_name=version_name, game_directory=game, assets_root=installation / 'assets',
                  assets_index_name=vanilla['assetIndex']['id'], auth_uuid='00000000-0000-4000-8000-000000000001',
                  auth_access_token='0', clientid='', auth_xuid='', user_type='legacy', version_type='release')
    game_args = list(arguments(vanilla, 'game', values))
    if '--uuid' in game_args:
        index = game_args.index('--uuid')
        del game_args[index:index + 2]
    command = ['java', '-Xmx4G', '-XX:ActiveProcessorCount=3', f'-Dponder.capture.output={output}',
               f'-Dponder.capture.scene={scene or ""}',
               f'-Dponder.capture.namespaces={",".join(namespaces)}',
               f'-Dponder.capture.farms={str(farms).lower()}',
               *arguments(neo, 'jvm', values), *arguments(vanilla, 'jvm', values), neo['mainClass'],
               *game_args, *arguments(neo, 'game', values), '--width', '768', '--height', '480']
    read, write = os.pipe()
    display = subprocess.Popen([str(xvfb), '-displayfd', str(write), '-screen', '0', '768x480x24',
                                '-nolisten', 'tcp'], pass_fds=(write,))
    os.close(write)
    try:
        with os.fdopen(read) as pipe:
            number = pipe.readline().strip()
        if not number:
            raise SystemExit('Xvfb failed to start.')
        environment = {**os.environ, 'DISPLAY': ':' + number, 'LIBGL_ALWAYS_SOFTWARE': '1', 'LP_NUM_THREADS': '3',
                       'ALSOFT_DRIVERS': 'null'}
        subprocess.run(command, cwd=game, env=environment, check=True)
    finally:
        display.terminate()
        display.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--installation', type=Path, required=True, help='Minecraft directory with NeoForge installed')
    parser.add_argument('--neoforge', default=DEFAULT_NEOFORGE, help='Installed NeoForge version')
    parser.add_argument('--mod', type=Path, action='append', required=True, help='A mod JAR to load. Repeat for dependencies and add-ons.')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--xvfb', type=Path, default=shutil.which('Xvfb'))
    parser.add_argument('--scene', help='Record a single schematic resource location')
    parser.add_argument('--namespace', action='append', default=[], help='Record registrations from this namespace. Repeat to include others.')
    parser.add_argument('--farms', action='store_true', help='Register the calculator’s original farm and generator storyboards')
    args = parser.parse_args()
    if args.xvfb is None:
        parser.error('Supply --xvfb or install Xvfb.')
    output = args.out.resolve()
    if output.exists() and any(output.iterdir()):
        parser.error('--out must be an empty directory')
    with tempfile.TemporaryDirectory(prefix='ponder-capture-') as temp:
        run_client(args.installation.resolve(), Path(temp), [mod.resolve() for mod in args.mod],
                   output, args.xvfb.resolve(), args.scene, args.namespace, args.farms, args.neoforge)
    if not (output / 'index.json').is_file():
        raise SystemExit('The client closed without a capture index.')
    index = json.loads((output / 'index.json').read_text())
    if index['errors'] or not index['scenes']:
        raise SystemExit('See the capture index for scenes that could not be recorded.')


if __name__ == '__main__':
    main()
