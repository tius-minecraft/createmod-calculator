"""Read the Java Edition, big-endian NBT used by Ponder structure templates."""
import gzip
from io import BytesIO
from struct import calcsize, unpack


def load(path):
    stream = BytesIO(gzip.decompress(path.read_bytes()))

    def number(fmt):
        fmt = ">" + fmt
        return unpack(fmt, stream.read(calcsize(fmt)))[0]

    def string():
        return stream.read(number("H")).decode("utf-8", errors="replace")

    def payload(tag):
        if tag in (1, 2, 3, 4, 5, 6):
            return number("bhiqfd"[tag - 1])
        if tag == 7:
            return stream.read(number("i"))
        if tag == 8:
            return string()
        if tag == 9:
            child = number("B")
            return [payload(child) for _ in range(number("i"))]
        if tag == 10:
            compound = {}
            while child := number("B"):
                name = string()
                compound[name] = payload(child)
            return compound
        if tag in (11, 12):
            return [number("i" if tag == 11 else "q") for _ in range(number("i"))]
        raise ValueError(f"Unknown NBT tag {tag}")

    root = number("B")
    string()
    return payload(root)
