"""Pack native-resolution sprites with a one-pixel sampling gutter."""
from functools import lru_cache
from io import BytesIO
import json

import numpy as np
from PIL import Image, ImageChops


class Atlas:
    SIZE = 2048  # Guaranteed by WebGL 1.

    def __init__(self, read, texture):
        self.read = read
        self.texture = texture
        self.shelves = []
        self.entries = []
        self.width = 1
        self.height = 0
        self.animations = {}

    @lru_cache(maxsize=None)
    def sprite(self, name, tint=None, quadrant=None, stacked=False):
        image = self.texture(name)
        if image is None:
            return None
        if quadrant is not None:
            size, tile = quadrant
            w, h = image.width // size, image.height // size
            x, y = tile % size * w, tile // size * h
            image = image.crop((x, y, x + w, y + h))
        animation = None
        if stacked:
            namespace, path = name.split(':', 1) if ':' in name else ('minecraft', name)
            location = f'assets/{namespace}/textures/{path}.png'
            metadata = self.read(location + '.mcmeta')
            if metadata and 'animation' in json.loads(metadata):
                spec = json.loads(metadata)['animation']
                with Image.open(BytesIO(self.read(location))) as raw:
                    source = raw.convert('RGBA')
                width = spec.get('width', min(source.size))
                height = spec.get('height', width)
                cols = source.width // width
                frame_count = cols * (source.height // height)
                frames = spec.get('frames') or list(range(frame_count))
                columns = min(8, len(frames))
                image = Image.new('RGBA', (columns * width, (len(frames) + columns - 1) // columns * height))
                for i, frame in enumerate(frames):
                    index = frame if isinstance(frame, int) else frame['index']
                    x, y = index % cols * width, index // cols * height
                    image.paste(source.crop((x, y, x + width, y + height)), (i % columns * width, i // columns * height))
                animation = (width, height, columns, len(frames), spec.get('frametime', 1))
        if tint is not None:
            alpha = image.getchannel('A')
            image = ImageChops.multiply(image, Image.new('RGBA', image.size, (*tint, 255)))
            image.putalpha(alpha)
        w, h = image.size
        if max(w, h) + 2 > self.SIZE:
            raise ValueError(f'Texture exceeds WebGL atlas: {name}')
        shelf = next((row for row in self.shelves if row[1] >= h + 2 and row[2] + w + 2 <= self.SIZE), None)
        if shelf is None:
            shelf = [self.height, h + 2, 0]
            self.shelves.append(shelf)
            self.height += h + 2
            if self.height > self.SIZE:
                raise ValueError('Ponder textures exceed the WebGL atlas')
        y, _, x = shelf
        shelf[2] += w + 2
        self.width = max(self.width, shelf[2])
        self.entries.append((x, y, image))
        rect = x + 1, y + 1, w, h
        if animation:
            self.animations[rect] = animation
        return rect

    def write(self, path):
        atlas = Image.new('RGBA', (self.width, max(1, self.height)))
        for x, y, texture in self.entries:
            bordered = np.pad(np.asarray(texture), ((1, 1), (1, 1), (0, 0)), mode='edge')
            atlas.paste(Image.fromarray(bordered), (x, y))
        atlas.save(path, optimize=True)
