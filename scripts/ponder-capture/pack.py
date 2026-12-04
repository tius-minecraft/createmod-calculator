#!/usr/bin/env python3
"""Pack recorder output for the browser and match it to the existing Ponder catalog."""
import argparse
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
import gzip
import json
from pathlib import Path
import shutil
import struct
import zlib

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
RAW_STRIDE = 28
PACKED_STRIDE = 22
NO_REFERENCE = 0xffffffff
UV_SCALE = 65536
VERTEX_LIMIT = 24 * 1024 * 1024


def pack_scene(source, target, scene, materials):
    original = gzip.decompress((source / scene['file']).read_bytes())
    magic, version, count, frames = struct.unpack_from('>4sIII', original)
    if (magic, version, count, frames) != (b'PCAP', 1, scene['meshCount'], scene['duration'] + 1):
        raise ValueError(f"Invalid capture header in {scene['file']}")
    cursor = 16
    raw = []
    max_coordinate = 0
    for mesh in range(count):
        material, size = struct.unpack_from('>II', original, cursor)
        cursor += 8
        if material >= len(materials) or not size or size % RAW_STRIDE or cursor + size > len(original):
            raise ValueError(f"Invalid mesh {mesh} in {scene['file']}")
        vertices = np.frombuffer(original, dtype=np.uint8, count=size, offset=cursor).reshape((-1, RAW_STRIDE))
        floats = vertices[:, :20].copy().view('<f4')
        if not np.isfinite(floats).all() or np.abs(floats[:, 3:]).max() >= 32768:
            raise ValueError(f"Invalid coordinates in mesh {mesh} of {scene['file']}")
        max_coordinate = max(max_coordinate, float(np.abs(floats[:, :3]).max()))
        raw.append((material, vertices, floats))
        cursor += size
    timeline = []
    for frame in range(frames):
        pitch, yaw, size = struct.unpack_from('>ffI', original, cursor)
        cursor += 12
        if not np.isfinite([pitch, yaw]).all() or cursor + size * 4 > len(original):
            raise ValueError(f"Invalid frame {frame} in {scene['file']}")
        draws = np.frombuffer(original, dtype='>u4', count=size, offset=cursor)
        if np.any(draws >= count):
            raise ValueError(f"Invalid draw command in frame {frame} of {scene['file']}")
        timeline.append((pitch, yaw, draws))
        cursor += size * 4
    if cursor != len(original):
        raise ValueError(f"Unexpected data at the end of {scene['file']}")

    position_scale = min(2048, int(32766 / max(1, max_coordinate)))
    if position_scale < 1:
        raise ValueError(f"Scene coordinates exceed the packed range in {scene['file']}")
    if len(original) <= VERTEX_LIMIT:
        size = write_chunk(target / scene['file'], raw, timeline, position_scale)
        return {**scene, 'bytes': size}

    chunks = []
    for start, end, ids in chunk_ranges(timeline, raw):
        ids = sorted(ids)
        remap = np.zeros(count, dtype='>u4')
        remap[ids] = np.arange(len(ids), dtype=np.uint32)
        local = [(pitch, yaw, remap[draws]) for pitch, yaw, draws in timeline[start:end]]
        filename = scene['file'].replace('.pcap.gz', f'~{start}.pcap.gz')
        size = write_chunk(target / filename, [raw[i] for i in ids], local, position_scale)
        chunks.append({'start': start, 'end': end - 1, 'file': filename, 'bytes': size,
                       'meshCount': len(ids), 'duration': end - start - 1})
    return {**scene, 'chunks': chunks, 'bytes': sum(chunk['bytes'] for chunk in chunks)}


def chunk_ranges(timeline, raw):
    """Bound the geometry allocated for a seek while sharing meshes within each span."""
    start = 0
    seen = set()
    geometry_size = 0
    for tick, (_, _, draws) in enumerate(timeline):
        used = set(map(int, draws))
        additions = sum(raw[index][1].nbytes for index in used - seen)
        if seen and geometry_size + additions > VERTEX_LIMIT:
            yield start, tick, seen
            start, seen, geometry_size = tick, set(), 0
            additions = sum(raw[index][1].nbytes for index in used)
        seen.update(used)
        geometry_size += additions
    yield start, len(timeline), seen


def write_chunk(destination, meshes, timeline, position_scale):
    latest_size, latest_uv = {}, {}
    quantized = []
    with destination.open('wb') as file, gzip.GzipFile(filename='', mode='wb', fileobj=file, compresslevel=6, mtime=0) as stream:
        stream.write(struct.pack('>4sIIII', b'PCAP', 2, len(meshes), len(timeline), position_scale))
        for mesh, (material, vertices, floats) in enumerate(meshes):
            position = np.rint(floats[:, :3] * position_scale).astype('<i2').view(np.uint8)
            uv = np.rint(floats[:, 3:] * UV_SCALE).astype('<i4').view(np.uint8)
            packed = np.concatenate((position, uv, vertices[:, 20:]), axis=1)
            key = material, len(vertices)
            uv_key = *key, zlib.crc32(uv)
            reference, encoded = NO_REFERENCE, packed
            score = int((packed == 0).sum())
            for candidate in sorted({latest_size.get(key), latest_uv.get(uv_key)} - {None}):
                delta = packed - quantized[candidate]
                similarity = int((delta == 0).sum()) + int((delta == 255).sum()) // 2
                if similarity > score:
                    reference, encoded, score = candidate, delta, similarity
            latest_size[key] = latest_uv[uv_key] = mesh
            quantized.append(packed)
            if packed.shape[1] != PACKED_STRIDE:
                raise AssertionError('Unexpected packed vertex layout')
            stream.write(struct.pack('>III', material, len(packed), reference))
            stream.write(encoded.T.tobytes())
        for pitch, yaw, draws in timeline:
            stream.write(struct.pack('>ffI', pitch, yaw, len(draws)))
            stream.write(draws.astype('>u4', copy=False).tobytes())
    return destination.stat().st_size


def match(catalog, recordings):
    by_schematic = defaultdict(list)
    components = defaultdict(set)
    for scene in recordings:
        by_schematic[scene['schematic']].append(scene)
    for component in catalog['components']:
        item = component['id']
        item = item if ':' in item else 'create:' + item
        for scene in component['scenes']:
            components[scene].add(item)
    matched, missing = {}, []
    for entry in catalog['scenes']:
        path = entry['path']
        if ':' not in path:
            path = 'create:' + path
        candidates = by_schematic.get(path, [])
        registered = [scene for scene in candidates if components[entry['id']].intersection(scene.get('components', []))]
        candidates = registered or candidates
        exact = [scene for scene in candidates if scene['title'] == entry['title']]
        selection = exact or candidates
        if len(selection) == 1:
            matched[entry['id']] = selection[0]
        else:
            missing.append(entry['id'])
    return matched, missing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Directory written by export.py')
    parser.add_argument('--catalog', type=Path, default=ROOT / 'src/assets/ponder-web/catalog.json')
    parser.add_argument('--out', type=Path, default=ROOT / 'src/assets/ponder-web/capture')
    parser.add_argument('--partial', action='store_true', help='Allow scenes absent from the current recording')
    args = parser.parse_args()
    original = json.loads((args.source / 'index.json').read_bytes())
    catalog = json.loads(args.catalog.read_bytes())
    matched, missing = match(catalog, original['scenes'])
    if not args.partial and (missing or original['errors']):
        raise SystemExit(f"Incomplete recording. Missing {missing}. Capture errors: {original['errors']}.")
    args.out.mkdir(parents=True, exist_ok=True)
    shutil.copytree(args.source / 'textures', args.out / 'textures', dirs_exist_ok=True)
    index = dict(original, scenes={})
    by_file = {}
    with ProcessPoolExecutor(max_workers=3) as workers:
        jobs = [(scene, workers.submit(pack_scene, args.source, args.out, scene, original['materials']))
                for scene in original['scenes']]
        for scene, job in jobs:
            by_file[scene['file']] = job.result()
    for id, scene in matched.items():
        index['scenes'][id] = by_file[scene['file']]
    mapped_files = {scene['file'] for scene in matched.values()}
    index['otherScenes'] = [scene for name, scene in by_file.items() if name not in mapped_files]
    (args.out / 'index.json').write_text(json.dumps(index, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(f"Packed {len(by_file)} recordings, {len(matched)} matched to the comparison catalog.")
    if missing:
        print(f'Missing {len(missing)} comparison scenes: {", ".join(missing)}')


if __name__ == '__main__':
    main()
