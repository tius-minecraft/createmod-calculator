"""Block-entity compatibility for Ponder world changes."""
import re


class BlockEntities:
    def __init__(self, create):
        entries = create / 'src/main/java/com/simibubi/create/AllBlockEntityTypes.java'
        self.types = {}
        for name, definition in re.findall(r'\.blockEntity\("([^"]+)"([^;]+)\.register\(\);', entries.read_text()):
            for arguments in re.findall(r'\.validBlocks?\(([^()]+)\)', definition):
                for field in re.findall(r'AllBlocks\.([A-Z_0-9]+)', arguments):
                    self.types['create:' + field.lower()] = 'create:' + name

    def keeps_data(self, before, after, entity_type=None):
        if before == after:
            return True
        return after in self.types and self.types[after] == (entity_type or self.types.get(before))
