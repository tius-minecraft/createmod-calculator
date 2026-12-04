"""Evaluate Create storyboard source against the browser scene model."""
from dataclasses import dataclass
import json
import math
import operator
import re
from pathlib import Path

import javalang
from javalang import tree


class Unsupported(ValueError):
    pass


@dataclass(frozen=True)
class Symbol:
    name: str

    def __str__(self):
        return self.name.rsplit('.', 1)[-1].lower()


DIRECTIONS = {'up': (0, 1, 0), 'down': (0, -1, 0), 'north': (0, 0, -1), 'south': (0, 0, 1),
              'west': (-1, 0, 0), 'east': (1, 0, 0)}
OPS = {'+': operator.add, '-': operator.sub, '*': operator.mul, '/': operator.truediv, '%': operator.mod,
       '>': operator.gt, '<': operator.lt, '>=': operator.ge, '<=': operator.le, '==': operator.eq,
       '!=': operator.ne, '&': operator.and_, '|': operator.or_, '^': operator.xor,
       '<<': operator.lshift, '>>': operator.rshift}


def offset(point, delta, multiplier=1):
    return tuple(value + multiplier * change for value, change in zip(point, delta))


def point(args):
    if len(args) == 1 and isinstance(args[0], (tuple, list)):
        return tuple(args[0])
    if len(args) == 3 and all(isinstance(value, (int, float)) for value in args):
        return tuple(args)
    raise Unsupported(f'Coordinates {args}')


def bounds(start, end):
    return tuple(min(a, b) for a, b in zip(start, end)) + tuple(max(a, b) for a, b in zip(start, end))


def positions(region):
    x, y, z, ex, ey, ez = region
    return {(a, b, c) for a in range(x, ex + 1) for b in range(y, ey + 1) for c in range(z, ez + 1)}


def selection(value):
    return value if isinstance(value, set) else {point([value])}


def direction(value):
    return DIRECTIONS.get(str(value), (0, 0, 0))


class Return(Exception):
    def __init__(self, value):
        self.value = value


class Break(Exception):
    pass


class Continue(Exception):
    pass


class Source:
    def __init__(self, folders, registries=None):
        self.classes = {}
        self.paths = {}
        self.registries = {'AllBlocks': 'create', 'AllItems': 'create', 'AllFluids': 'create',
                           'Items': 'minecraft', 'Blocks': 'minecraft', 'Fluids': 'minecraft', 'EntityType': 'minecraft',
                           **(registries or {})}
        if isinstance(folders, (str, Path)):
            folders = [folders]
        for folder in folders:
            folder = Path(folder)
            paths = [folder] if folder.is_file() else sorted(folder.rglob('*.java'))
            for path in paths:
                parsed = javalang.parse.parse(path.read_text())
                prefix = parsed.package.name + '.' if parsed.package else ''
                for item in parsed.types:
                    qualified = prefix + item.name
                    self.classes[qualified] = item
                    self.classes.setdefault(item.name, item)
                    self.paths.setdefault(path.resolve(), qualified)

    def member(self, owner, name):
        cls = self.classes.get(owner)
        if cls:
            for declaration in cls.fields:
                for variable in declaration.declarators:
                    if variable.name == name:
                        return variable.initializer
        return None

    def method(self, owner, name, count):
        cls = self.classes.get(owner)
        if cls:
            return next((m for m in cls.methods if m.name == name and len(m.parameters) == count), None)
        return None


class Java:
    def __init__(self, source, owner, runtime):
        self.source, self.owner, self.runtime = source, owner, runtime
        self.fields = {}

    def method(self, name, args, owner=None):
        owner = owner or self.owner
        if name == 'boxTransfer' and len(args) == 3 and isinstance(args[2], Target):
            args[2].data['chainTransfer'] = offset(args[0], args[1], -1)
            return
        method = self.source.method(owner, name, len(args))
        if method is None:
            raise Unsupported(f'{owner}.{name}/{len(args)}')
        env = dict(zip((p.name for p in method.parameters), args))
        before, self.owner = self.owner, owner
        try:
            self.statement(method.body, env)
        except Return as result:
            return result.value
        finally:
            self.owner = before

    def statement(self, node, env):
        if node is None:
            return
        if isinstance(node, list):
            for child in node:
                self.statement(child, env)
        elif isinstance(node, (tree.VariableDeclaration, tree.LocalVariableDeclaration)):
            for variable in node.declarators:
                env[variable.name] = self.value(variable.initializer, env)
        elif isinstance(node, tree.StatementExpression):
            self.value(node.expression, env)
        elif isinstance(node, tree.BlockStatement):
            self.statement(node.statements, env)
        elif isinstance(node, tree.IfStatement):
            self.statement(node.then_statement if self.value(node.condition, env) else node.else_statement, env)
        elif isinstance(node, tree.ReturnStatement):
            raise Return(self.value(node.expression, env))
        elif isinstance(node, tree.BreakStatement):
            raise Break()
        elif isinstance(node, tree.ContinueStatement):
            raise Continue()
        elif isinstance(node, tree.ForStatement):
            control = node.control
            if isinstance(control, tree.EnhancedForControl):
                for value in self.value(control.iterable, env):
                    env[control.var.declarators[0].name] = value
                    try:
                        self.statement(node.body, env)
                    except Continue:
                        continue
                    except Break:
                        break
            else:
                for init in control.init if isinstance(control.init, list) else [control.init]:
                    self.statement(init, env) if isinstance(init, tree.VariableDeclaration) else self.value(init, env)
                for _ in range(10000):
                    if control.condition is not None and not self.value(control.condition, env):
                        break
                    try:
                        self.statement(node.body, env)
                    except Continue:
                        pass
                    except Break:
                        break
                    for update in control.update or []:
                        self.value(update, env)
                else:
                    raise Unsupported('Loop exceeded 10000 iterations')
        elif isinstance(node, tree.Statement) and not node.children:
            pass
        else:
            raise Unsupported(type(node).__name__)

    def lookup(self, path, env):
        qualifiers = path.split('.')
        head = qualifiers[0]
        if head in env:
            value = env[head]
        else:
            initializer = self.source.member(self.owner, head)
            value = self.value(initializer, env) if initializer is not None else Symbol(head)
        for part in qualifiers[1:]:
            value = self.member(value, part)
        return value

    def member(self, receiver, name):
        if isinstance(receiver, Target):
            return receiver.child(name)
        if name == 'length' and isinstance(receiver, (str, list, tuple)):
            return len(receiver)
        if isinstance(receiver, tuple):
            coordinates = {'x': 0, 'y': 1, 'z': 2}
            if name in coordinates:
                return receiver[coordinates[name]]
        if isinstance(receiver, Symbol):
            if receiver.name == 'PackagerBlockEntity' and name == 'CYCLE':
                return 20
            if receiver.name == 'Iterate':
                options = {'trueAndFalse': [True, False], 'falseAndTrue': [False, True],
                           'zeroAndOne': [0, 1], 'positiveAndNegative': [1, -1],
                           'directions': builtin(Symbol('Direction'), 'values', []),
                           'horizontalDirections': [Symbol('Direction.' + d) for d in ('SOUTH', 'WEST', 'NORTH', 'EAST')],
                           'axes': [Symbol('Axis.' + axis) for axis in 'XYZ']}
                if name in options:
                    return options[name]
            if receiver.name == 'FluidPipeBlock' and name == 'PROPERTY_BY_DIRECTION':
                return {Symbol('Direction.' + d.upper()): Symbol(d) for d in DIRECTIONS}
            if receiver.name == 'Vec3' and name == 'ZERO' or receiver.name == 'BlockPos' and name == 'ZERO':
                return (0, 0, 0)
            if receiver.name == 'ItemStack' and name == 'EMPTY':
                return 'minecraft:air'
            if receiver.name in self.source.registries:
                ns = self.source.registries[receiver.name]
                return ns + ':' + name.lower()
            if receiver.name == 'Math' and name == 'PI':
                return math.pi
            initializer = self.source.member(receiver.name, name)
            if initializer is not None:
                return self.value(initializer, {})
            return Symbol(receiver.name + '.' + name)
        raise Unsupported(f'{receiver!r}.{name}')

    def value(self, node, env, receiver=None):
        if node is None:
            return None
        if isinstance(node, tree.Literal):
            literal = node.value
            if literal in ('true', 'false', 'null'):
                result = {'true': True, 'false': False, 'null': None}[literal]
            elif literal.startswith(('"', "'")):
                result = json.loads(literal) if literal.startswith('"') else literal[1:-1]
            else:
                number = literal.replace('_', '')
                if number.lower().startswith('0x'):
                    result = int(number.rstrip('lL'), 16)
                else:
                    result = float(number.rstrip('fFdD')) if re.search(r'[.efFdD]', number) else int(number.rstrip('lL'))
        elif isinstance(node, tree.MemberReference):
            location = self.lookup(node.qualifier, env) if node.qualifier else receiver
            result = self.member(location, node.member) if location is not None else self.lookup(node.member, env)
        elif isinstance(node, tree.MethodInvocation):
            args = [self.value(arg, env) for arg in node.arguments]
            location = self.lookup(node.qualifier, env) if node.qualifier else receiver
            result = self.call(location, node.member, args)
        elif isinstance(node, tree.ClassCreator):
            result = self.construct(node.type.name, [self.value(arg, env) for arg in node.arguments])
        elif isinstance(node, tree.ArrayCreator):
            result = self.value(node.initializer, env) if node.initializer else [None] * self.value(node.dimensions[0], env)
        elif isinstance(node, tree.ArrayInitializer):
            result = [self.value(arg, env) for arg in node.initializers]
        elif isinstance(node, tree.BinaryOperation):
            left = self.value(node.operandl, env)
            if node.operator == '||':
                return left or self.value(node.operandr, env)
            if node.operator == '&&':
                return left and self.value(node.operandr, env)
            right = self.value(node.operandr, env)
            if node.operator == '+' and (isinstance(left, str) or isinstance(right, str)):
                return str(left) + str(right)
            if node.operator == '/' and isinstance(left, int) and isinstance(right, int):
                return int(left / right)
            return OPS[node.operator](left, right)
        elif isinstance(node, tree.Assignment):
            target = node.expressionl
            value = self.value(node.value, env)
            if node.type != '=':
                value = OPS[node.type[:-1]](self.value(target, env), value)
            target_object = self.lookup(target.qualifier, env) if getattr(target, 'qualifier', None) else None
            if isinstance(target_object, Target):
                target_object.invoke('setField', [target.member, value])
            elif target.selectors and isinstance(target.selectors[0], tree.ArraySelector):
                env[target.member][self.value(target.selectors[0].index, env)] = value
            else:
                env[target.member] = value
            return value
        elif isinstance(node, tree.TernaryExpression):
            return self.value(node.if_true if self.value(node.condition, env) else node.if_false, env)
        elif isinstance(node, tree.Cast):
            value = self.value(node.expression, env)
            result = int(value) if node.type.name in ('byte', 'short', 'int', 'long') else value
        elif isinstance(node, tree.ClassReference):
            result = Symbol(node.type.name)
        elif isinstance(node, tree.LambdaExpression):
            def function(*args):
                scope = env.copy()
                for param, arg in zip(node.parameters, args):
                    scope[getattr(param, 'name', getattr(param, 'member', ''))] = arg
                if isinstance(node.body, list):
                    try:
                        self.statement(node.body, scope)
                    except Return as outcome:
                        return outcome.value
                else:
                    return self.value(node.body, scope)
            return function
        elif isinstance(node, tree.MethodReference):
            name = node.method.member
            location = self.value(node.expression, env)
            def reference(*args):
                return self.call(location, name, args)
            reference.method_name = name
            return reference
        else:
            raise Unsupported(type(node).__name__)

        for sub in getattr(node, 'selectors', None) or []:
            result = result[self.value(sub.index, env)] if isinstance(sub, tree.ArraySelector) else self.value(sub, env, result)
        unary = {'-': operator.neg, '+': operator.pos, '!': operator.not_, '~': operator.invert}
        for op in reversed(getattr(node, 'prefix_operators', None) or []):
            if op in ('++', '--'):
                result += 1 if op == '++' else -1
                env[node.member] = result
            else:
                result = unary[op](result)
        for op in getattr(node, 'postfix_operators', None) or []:
            env[node.member] = result + (1 if op == '++' else -1)
        return result

    def construct(self, kind, args):
        if kind == 'CreateSceneBuilder':
            return args[0]
        if kind in ('BlockPos', 'Vec3', 'Vec3i'):
            return point(args)
        if kind == 'AABB':
            return Box(args)
        if kind in ('ArrayList', 'LinkedList'):
            return list(args[0]) if args and isinstance(args[0], (list, tuple)) else []
        if kind in ('HashSet', 'LinkedHashSet'):
            return set(args[0]) if args and isinstance(args[0], (list, tuple, set)) else set()
        if kind in ('CompoundTag', 'HashMap', 'LinkedHashMap'):
            return {}
        if kind == 'ItemStack':
            return args[0]
        if kind == 'FluidStack':
            return Fluid(args[0], args[1])
        if kind == 'Object':
            return object()
        return Spec(kind, args)

    def call(self, value, name, args):
        if value is None:
            return self.method(name, args)
        if isinstance(value, (Runtime, Operations, Helper, Box, Caption, State, Spec, Target)):
            return value.invoke(name, args)
        if isinstance(value, Symbol):
            if value.name == 'PackageItem' and name in ('addAddress', 'clearAddress') and isinstance(args[0], str):
                self.runtime.package_addresses[args[0]] = str(args[1]) if name == 'addAddress' else ''
            if self.source.method(value.name, name, len(args)):
                return self.method(name, args, value.name)
            return builtin(value, name, args)
        if isinstance(value, tuple):
            return vector_method(value, name, args)
        if isinstance(value, set):
            if name in ('add', 'subtract', 'substract', 'intersect') and isinstance(args[0], set):
                return {'add': operator.or_, 'subtract': operator.sub, 'substract': operator.sub,
                        'intersect': operator.and_}[name](value, args[0])
            if name == 'copy':
                return value.copy()
        if isinstance(value, str):
            if ':' in value and name in ('get', 'getId', 'asStack', 'copy', 'copyWithCount', 'getItem', 'getSource',
                                        'getFluidType', 'set', 'setCount'):
                return value
            if ':' in value and name in ('getDefaultState', 'defaultBlockState', 'withPropertiesOf', 'getAxisState'):
                if name == 'getAxisState' and value in ('create:fluid_pipe', 'create:encased_fluid_pipe'):
                    axis = 'xyz'.index(str(args[0]))
                    return self.runtime.state(value, {face: str(bool(delta[axis])).lower() for face, delta in DIRECTIONS.items()})
                return self.runtime.state(value, {'axis': str(args[0])} if name == 'getAxisState' else {})
            if name in ('toString', 'getString'):
                return value
            if name == 'toLowerCase':
                return value.lower()
            if name == 'getPath':
                return value.split(':')[-1]
            if name == 'getHoverName':
                return value.split(':')[-1].replace('_', ' ').title()
            if name == 'append':
                return value + str(args[0])
            if name == 'getBucket':
                return value + '_bucket'
            if name == 'create' and isinstance(args[0], Target):
                return Target(args[0].scene, value.split(':')[-1], {'point': (0, 0, 0)})
        if isinstance(value, (list, dict, set)):
            if name == 'get':
                return value[args[0]]
            if name == 'add':
                return (value.append if isinstance(value, list) else value.add)(args[0])
            if name == 'size':
                return len(value)
            if name == 'forEach':
                for item in value:
                    args[0](item)
                return None
            if name == 'isEmpty':
                return not value
            if name == 'values' and isinstance(value, dict):
                return list(value.values())
            if isinstance(value, dict) and name.startswith('put'):
                value[str(args[0])] = args[1]
                return None
        if name == 'accept' and callable(value):
            return value(*args)
        raise Unsupported(f'{type(value).__name__}.{name}/{len(args)}')


def vector_method(value, name, args):
    if name in DIRECTIONS:
        return offset(value, DIRECTIONS[name], args[0] if args else 1)
    if name in ('above', 'below'):
        return offset(value, DIRECTIONS['up' if name == 'above' else 'down'], args[0] if args else 1)
    if name in ('add', 'offset', 'subtract'):
        return offset(value, point(args), -1 if name == 'subtract' else 1)
    if name in ('multiply', 'scale'):
        factors = [args[0]] * 3 if len(args) == 1 else args
        return tuple(a * b for a, b in zip(value, factors))
    if name == 'relative':
        return offset(value, direction(args[0]), args[1] if len(args) > 1 else 1)
    if name in ('getX', 'getY', 'getZ', 'x', 'y', 'z'):
        return value['xyz'.index(name[-1].lower())]
    if name == 'immutable':
        return value
    if name == 'lerp':
        a, f = args
        return tuple(x + (y - x) * f for x, y in zip(value, a))
    if name == 'normalize':
        length = math.hypot(*value)
        return tuple(x / length for x in value) if length else value
    if name == 'distanceTo':
        return math.dist(value, args[0])
    raise Unsupported('vector.' + name)


def builtin(symbol, name, args):
    kind = symbol.name
    if name in ('getOpposite', 'getClockWise', 'getCounterClockWise'):
        order = ['north', 'east', 'south', 'west']
        current = str(symbol)
        if name == 'getOpposite' and current in ('up', 'down'):
            return Symbol('Direction.' + ('UP' if current == 'down' else 'DOWN'))
        delta = {'getOpposite': 2, 'getClockWise': 1, 'getCounterClockWise': -1}[name]
        return Symbol('Direction.' + order[(order.index(current) + delta) % 4].upper())
    if name == 'getAxis':
        return Symbol('Axis.' + ('X' if str(symbol) in ('east', 'west') else 'Y' if str(symbol) in ('up', 'down') else 'Z'))
    if name == 'getNormal':
        return direction(symbol)
    if kind == 'Direction' and name == 'values':
        return [Symbol('Direction.' + d.upper()) for d in ('down', 'up', 'north', 'south', 'west', 'east')]
    if kind.split('.')[-1] in ('Math', 'Mth'):
        funcs = {'sin': math.sin, 'cos': math.cos, 'sqrt': math.sqrt, 'abs': abs, 'floor': math.floor, 'ceil': math.ceil,
                 'min': min, 'max': max, 'round': lambda n: math.floor(n + .5), 'signum': lambda x: (x > 0) - (x < 0),
                 'clamp': lambda n, lo, hi: min(max(n, lo), hi)}
        if name in funcs:
            return funcs[name](*args)
    if kind in ('Vec3', 'VecHelper'):
        if name in ('atLowerCornerOf', 'atLowerCornerOfWithOffset'):
            return offset(args[0], args[1:]) if len(args) > 1 else args[0]
        if name in ('atCenterOf', 'getCenterOf', 'getCenterOfBlock'):
            return offset(point(args), (.5, .5, .5))
    if kind == 'Component' and name in ('literal', 'translatable'):
        return args[0]
    if kind == 'FluidHelper' and name == 'convertToStill':
        return args[0].replace('flowing_', '')
    if kind == 'PackageStyles' and name == 'getDefaultBox':
        return 'create:cardboard_package_12x12'
    if kind in ('List', 'Arrays', 'ImmutableList', 'Set') and name in ('of', 'asList'):
        return args
    if kind == 'PackageItem' and name in ('addAddress', 'clearAddress'):
        return args[0]
    if kind == 'NBTHelper' and name in ('writeEnum', 'putMarker'):
        args[0][args[1]] = str(args[2]) if name == 'writeEnum' else True
        return None
    if kind == 'String' and name == 'valueOf':
        return str(args[0])
    if kind == 'String' and name == 'format':
        return args[0] % tuple(args[1:])
    if name in ('asResource', 'parse', 'fromNamespaceAndPath', 'withDefaultNamespace'):
        if len(args) == 2:
            return args[0] + ':' + args[1]
        return args[0] if ':' in args[0] else ('create:' if kind == 'Create' else 'minecraft:') + args[0]
    return Spec(kind + '.' + name, args)


@dataclass
class Spec:
    kind: str
    args: list

    def invoke(self, name, args):
        if self.kind == 'FactoryPanelPosition' and name == 'pos':
            return self.args[0]
        if self.kind == 'MutableObject':
            if name == 'getValue':
                return self.args[0]
            if name == 'setValue':
                self.args = args
                return None
        if self.kind in ('Couple.create', 'Pair.of') and name in ('getFirst', 'getSecond'):
            return self.args[0 if name == 'getFirst' else 1]
        return Spec(self.kind + '.' + name, [*self.args, *args])


@dataclass
class State:
    name: str
    props: dict
    schema: dict | None = None

    def invoke(self, name, args):
        if name == 'getShape':
            if self.name == 'create:shaft':
                axis = self.props.get('axis', 'y')
                return Box([tuple(0 if a == axis else .375 for a in 'xyz'),
                            tuple(1 if a == axis else .625 for a in 'xyz')])
            return Box([(0, 0, 0), (1, 1, 1)])
        if name in ('setValue', 'trySetValue', 'cycle', 'getValue', 'hasProperty'):
            key = str(args[0])
            key = {'horizontal_facing': 'facing', 'vertical_facing': 'facing', 'axis_along_first_coordinate': 'axis_along_first'}.get(key, key)
            if name == 'getValue':
                value = self.props.get(key, 'false')
                return Symbol('Direction.' + value.upper()) if value in DIRECTIONS else value == 'true' if value in ('true', 'false') else value
            if name == 'hasProperty':
                return key in self.props
            if len(args) > 1:
                value = str(args[1]).lower()
            else:
                options = (self.schema or {}).get(key, ('false', 'true'))
                current = self.props.get(key, options[0])
                index = options.index(current) + 1 if current in options else 0
                value = options[index % len(options)]
            return State(self.name, {**self.props, key: value}, self.schema)
        raise Unsupported('BlockState.' + name)


class Box:
    def __init__(self, args):
        if len(args) == 1:
            self.low, self.high = args[0], offset(args[0], (1, 1, 1))
        elif len(args) == 2:
            self.low, self.high = args
        else:
            self.low, self.high = args[:3], args[3:]

    def invoke(self, name, args):
        if name == 'bounds':
            return self
        if name == 'getCenter':
            return tuple((a + b) / 2 for a, b in zip(self.low, self.high))
        vec = (args[0],) * 3 if len(args) == 1 and isinstance(args[0], (int, float)) else point(args)
        if name == 'move':
            return Box([offset(self.low, vec), offset(self.high, vec)])
        if name in ('inflate', 'deflate'):
            sign = 1 if name == 'inflate' else -1
            return Box([offset(self.low, vec, -sign), offset(self.high, vec, sign)])
        if name == 'expandTowards':
            return Box([offset(self.low, tuple(min(c, 0) for c in vec)), offset(self.high, tuple(max(c, 0) for c in vec))])
        if name == 'contract':
            return Box([offset(self.low, tuple(-min(c, 0) for c in vec)), offset(self.high, tuple(-max(c, 0) for c in vec))])
        raise Unsupported('AABB.' + name)


class Helper:
    def __init__(self, size, mode=''):
        self.size, self.mode = size, mode

    def invoke(self, name, args):
        if name in ('grid', 'select', 'vector'):
            return Helper(self.size, name)
        w, h, d = self.size
        if self.mode == 'select':
            if name == 'position':
                return {point(args)}
            if name in ('fromTo', 'cuboid'):
                a, b = args if len(args) == 2 else (args[:3], args[3:])
                if name == 'cuboid':
                    b = offset(a, b)
                return positions(bounds(a, b))
            if name in ('layer', 'layersFrom', 'layers', 'everywhere'):
                bottom = args[0] if name in ('layer', 'layersFrom') else 0
                layers = {'layer': 1, 'layers': args[0] if args else 1, 'layersFrom': h - bottom, 'everywhere': h}[name]
                return positions((0, bottom, 0, w - 1, bottom + layers - 1, d - 1))
            if name == 'column':
                x, z = args
                return positions((x, 0, z, x, h - 1, z))
        if name in ('at', 'of'):
            return point(args)
        if name in ('topOf', 'centerOf'):
            return offset(point(args), (.5, 1 if name == 'topOf' else .5, .5))
        if name == 'blockSurface':
            return offset(offset(point(args[:-1]), (.5, .5, .5)), direction(args[-1]), .5)
        raise Unsupported('SceneBuildingUtil.' + name)


class Caption:
    def __init__(self, runtime, op, duration, location=None, facing=None):
        self.runtime = runtime
        self.event = runtime.emit(op, duration=duration, point=location or (0, 0, 0), direction=str(facing),
                                  color='WHITE', near=op == 'control', text='')

    def invoke(self, name, args):
        if name in ('text', 'colored', 'pointAt', 'withItem', 'sharedText'):
            key = {'colored': 'color', 'pointAt': 'point', 'withItem': 'item', 'sharedText': 'shared'}.get(name, name)
            self.event[key] = str(args[0]).upper() if name == 'colored' else args[0]
        elif name == 'placeNearTarget':
            self.event['near'] = True
        elif name == 'attachKeyFrame':
            self.runtime.keyframes.append(self.runtime.tick + 6)
        elif name in ('rightClick', 'leftClick', 'scroll', 'whileSneaking', 'showing', 'whileCTRL', 'independent'):
            self.event[name] = True
        else:
            self.runtime.missing.add('caption.' + name)
        return self


@dataclass(frozen=True)
class Fluid:
    item: str
    amount: float


class Target:
    """Record the state written by a storyboard callback for a block entity or mob."""
    def __init__(self, scene, kind, data, path=''):
        self.scene, self.kind, self.data, self.path = scene, kind, data, path

    def child(self, name):
        return Target(self.scene, self.kind, self.data, self.path + '.' + name)

    def invoke(self, name, args):
        fields = {'setAnimatedSpeed': 'AnimatedSpeed', 'setYRot': 'yaw', 'setXRot': 'pitch',
                  'setItem': 'item', 'setConductor': 'conductor', 'setCount': 'count', 'setValue': 'value',
                  'setMode': 'mode', 'setTargetAngle': 'TargetAngle', 'setColor': 'Color'}
        if name in ('getTankInventory', 'getBehaviour', 'getPrimaryHandler', 'getLevel', 'getCapability', 'getFilter',
                    'getInventory', 'getPressingBehaviour', 'get', 'position'):
            if name == 'position' and 'point' in self.data:
                return self.data['point']
            return self.child(name)
        if name == 'getBlockPos':
            return self.data.get('pos', (0, 0, 0))
        if name in ('setPos', 'setPosRaw', 'moveTo', 'setDeltaMovement', 'teleportTo'):
            if name == 'moveTo' and len(args) > 3:
                self.data['yaw'] = args[3]
            self.data['velocity' if name == 'setDeltaMovement' else 'point'] = point(args[:3])
        elif name in fields:
            value = args[0]
            self.data[fields[name]] = str(value) if isinstance(value, Symbol) else value
        elif self.path == '.connections' and name in ('add', 'remove'):
            self.data['chainLink'] = {'offset': args[0], 'connected': name == 'add'}
        elif name == 'startAnimation' and self.kind == 'blockEntity' and len(args) == 2:
            item = args[0]
            self.data['frogAnimation'] = {'item': item, 'deposit': args[1], 'address': self.scene.package_addresses.get(item, '') if isinstance(item, str) else ''}
        elif name == 'applyMaterialIfValid' and isinstance(args[0], str):
            self.data['wheelMaterial'] = args[0]
        elif name in ('discard', 'remove', 'kill'):
            self.data['hide'] = True
        elif name in ('start', 'startProcessingBasin', 'startProcessing', 'armAnimation'):
            self.data.update(Running=True, RunningTicks=0)
        elif name in ('setFluid', 'setContainedFluid', 'fill', 'drain'):
            value = args[0]
            if isinstance(value, Fluid) and isinstance(value.item, str):
                self.data.update(fluid=value.item, amount=-value.amount if name == 'drain' else value.amount,
                                 fluidOperation=name)
            elif name == 'drain' and isinstance(value, (int, float)):
                self.data.update(amount=-value, fluidOperation=name)
        elif name in ('setStackInSlot', 'setFilter', 'insertItem'):
            self.data['filter' if name == 'setFilter' else 'displayItem'] = args[-2 if name == 'insertItem' else -1]
        elif name == 'setField':
            self.data[args[0]] = args[1]
        elif name not in ('setNoGravity', 'setNoAi', 'onSpeedChanged', 'setOnGround', 'setOnFire', 'setSecondsOnFire', 'setInvisible'):
            self.scene.missing.add(self.kind + '.' + name)
        return None


class Runtime:
    def __init__(self, world, assets):
        self.size = world['size']
        self.assets = assets
        self.tick, self.finish, self.next_id = 0, None, 0
        self.base = (0, 0, 5)
        self.config = {}
        self.actions, self.keyframes = [], []
        self.original = {tuple(block['pos']): State(state['Name'], state.get('Properties', {}), self.schema(state['Name']))
                         for block in world['blocks'] if (state := world['palette'][block['state']])}
        self.blocks = self.original.copy()
        self.entities = {}
        self.element_links = {}
        self.created_elements = {}
        self.missing = set()
        self.nbt = {tuple(block['pos']): block.get('nbt', {}) for block in world['blocks']}
        self.package_addresses = {}
        self.speeds = {p: fields.get('Speed', 0) for p, fields in self.nbt.items()}
        self.entity_types = {p: fields.get('id') for p, fields in self.nbt.items()}
        self.title = self.title_id = ''

    def emit(self, op, **args):
        action = {'op': op, 'tick': self.tick, **args}
        self.actions.append(action)
        return action

    def link(self):
        self.next_id += 1
        return self.next_id

    def state(self, name, values):
        name = name.replace('minecraft:redstone_dust', 'minecraft:redstone')
        defaults = next((st.props for st in self.original.values() if st.name == name), {})
        return State(name, {**defaults, **values}, self.schema(name))

    def schema(self, name):
        return self.assets.properties(name) if self.assets else {}

    def replace(self, selected, change, particles=False, restore=False):
        for p in sorted(selected):
            previous = self.blocks.get(p, State('minecraft:air', {}))
            state = change(previous)
            if not isinstance(state, State):
                self.missing.add('world.blockState')
                continue
            self.blocks[p] = state
            registry = self.assets.block_entities if self.assets else None
            compatible = registry.keeps_data(previous.name, state.name, self.entity_types.get(p)) if registry else previous.name == state.name
            if restore:
                self.entity_types[p] = self.nbt.get(p, {}).get('id')
                self.speeds[p] = self.nbt.get(p, {}).get('Speed', 0)
            elif not compatible:
                self.entity_types[p] = registry.types.get(state.name) if registry else None
                self.speeds[p] = 0
            self.emit('block', pos=p, state=state, resetSpeed=not compatible or restore, speed=self.speeds.get(p, 0),
                      **({'restoreData': True} if restore else {}))
            if particles:
                self.emit('effect', effect='debris', pos=p)

    def entity(self, kind, location, velocity=(0, 0, 0), **fields):
        link = self.link()
        self.entities[link] = kind
        self.emit('sprite', id=link, group=kind, point=location, velocity=velocity, **fields)
        return link

    def invoke(self, name, args):
        if name in ('world', 'special', 'overlay', 'effects'):
            return Operations(self, name)
        if name == 'debug':
            return Spec('scene.debug', args)
        if name == 'getWorld':
            return self
        if name == 'addParticle':
            self.emit('effect', effect='wifi' if any('WiFiParticle' in str(value) for value in args[:1]) else 'particle',
                      pos=point(args[1:4]))
            return None
        if name == 'addInstruction' and callable(args[0]):
            try:
                args[0](self)
            except Unsupported as exc:
                self.missing.add('scene.addInstruction.' + str(exc))
            return None
        if name == 'addInstruction' and isinstance(args[0], Spec) and args[0].kind == 'CreateParrotInstruction':
            _, _direction, element = args[0].args
            if isinstance(element, Spec) and element.kind in ('ParrotElementImpl', 'ChainConveyorParrotElement'):
                self.created_elements[id(element)] = self.entity('parrot', element.args[0], fade=10,
                    **({'wrench': True} if element.kind == 'ChainConveyorParrotElement' else {}))
                return None
        if name == 'linkElement' and id(args[0]) in self.created_elements:
            self.element_links[id(args[1])] = self.created_elements[id(args[0])]
            return None
        if name == 'idle':
            self.tick += args[0]
        elif name == 'title':
            self.title_id, self.title = args
        elif name == 'configureBasePlate':
            self.base = args
        elif name == 'showBasePlate':
            x, z, s = self.base
            self.emit('show', cells=sorted(positions((x, 0, z, x + s - 1, 0, z + s - 1))), direction=(0, 0, 0))
        elif name == 'scaleSceneView':
            self.config['zoom'] = args[0]
        elif name == 'setSceneOffsetY':
            self.config['offsetY'] = args[0]
        elif name == 'rotateCameraY':
            self.emit('camera', degrees=args[0])
        elif name == 'markAsFinished':
            self.finish = self.tick
        elif name in ('addKeyframe', 'addLazyKeyframe'):
            self.keyframes.append(self.tick + (6 if name == 'addLazyKeyframe' else 0))
        elif name == 'getCurrentTime':
            return self.tick
        elif name not in ('setNextUpEnabled', 'removeShadow', 'debug'):
            self.missing.add('scene.' + name)
        return None


class Operations:
    def __init__(self, scene, kind):
        self.scene, self.kind = scene, kind

    def invoke(self, name, args):
        try:
            implementation = getattr(self, self.kind)
            return implementation(name, args)
        except (Unsupported, TypeError, AttributeError, IndexError, KeyError, ValueError):
            self.scene.missing.add(self.kind + '.' + name)
            return None

    def world(self, name, args):
        scene = self.scene
        emit = scene.emit
        if name in ('showSection', 'hideSection'):
            emit('show' if name == 'showSection' else 'hide', cells=sorted(selection(args[0])), direction=direction(args[1]))
        elif name in ('showIndependentSection', 'showIndependentSectionImmediately', 'makeSectionIndependent',
                      'showSectionAndMerge', 'glueBlockOnto'):
            merge = name in ('showSectionAndMerge', 'glueBlockOnto')
            link = args[2] if merge else scene.link()
            emit('merge' if merge else 'section', cells=sorted(selection(args[0])), section=link,
                 direction=direction(args[1]) if len(args) > 1 else (0, 0, 0), immediate=len(args) == 1)
            return link
        elif name == 'hideIndependentSection':
            emit('hideSection', section=args[0], direction=direction(args[1]))
        elif name == 'moveSection':
            emit('move', section=args[0], delta=args[1], duration=args[2])
        elif name == 'rotateSection':
            emit('rotate', section=args[0], delta=args[1:4], duration=args[4])
        elif name in ('configureCenterOfRotation', 'configureStabilization'):
            emit('pivot' if name == 'configureCenterOfRotation' else 'stabilize', section=args[0], point=args[1])
        elif name in ('setKineticSpeed', 'multiplyKineticSpeed', 'modifyKineticSpeed'):
            for position in sorted(selection(args[0]) & scene.blocks.keys()):
                start = scene.speeds.get(position, 0)
                end = args[1] if name == 'setKineticSpeed' else start * args[1] if name == 'multiplyKineticSpeed' else args[1](start)
                scene.speeds[position] = end
                emit('speed', cells=[position], speed=end)
        elif name in ('setBlock', 'setBlocks', 'replaceBlocks', 'modifyBlock', 'modifyBlocks', 'restoreBlocks',
                      'destroyBlock', 'cycleBlockProperty', 'toggleRedstonePower'):
            selected = selection(args[0])
            if name == 'restoreBlocks':
                for position in sorted(selected):
                    scene.replace({position}, lambda _: scene.original.get(position, State('minecraft:air', {})), restore=True)
            elif name == 'destroyBlock':
                scene.replace(selected, lambda _: State('minecraft:air', {}), True)
            elif name == 'toggleRedstonePower':
                scene.replace(selected & scene.blocks.keys(), lambda st: State(st.name, {
                    **st.props, **{key: '0' if st.props[key] != '0' else '15' for key in ('power',) if key in st.props},
                    **{key: 'false' if st.props[key] == 'true' else 'true' for key in ('powered', 'lit') if key in st.props}}, st.schema))
            elif name == 'cycleBlockProperty':
                scene.replace(selected, lambda st: st.invoke('cycle', [args[1]]))
            elif name in ('modifyBlock', 'modifyBlocks'):
                scene.replace(selected, args[1], bool(args[2]) if len(args) > 2 else False)
            else:
                scene.replace(selected, lambda _: args[1], bool(args[2]) if len(args) > 2 else False)
        elif name in ('createItemEntity', 'createItemOnBelt', 'createItemOnBeltLike', 'createEntity'):
            if name == 'createEntity':
                target = args[0](Target(scene, 'world', {}))
                if not isinstance(target, Target):
                    raise Unsupported(name)
                data = target.data.copy()
                return scene.entity(target.kind, data.pop('point'), data.pop('velocity', (0, 0, 0)), **data)
            pos = args[0] if name == 'createItemEntity' else offset(args[0], (.5, .83, .5))
            velocity = args[1] if name == 'createItemEntity' else tuple(.025 * v for v in direction(args[1]))
            return scene.entity(name, pos, velocity, item=args[2], pos=args[0],
                                **({'insertion': direction(args[1])} if name != 'createItemEntity' else {}))
        elif name in ('removeItemsFromBelt', 'stallBeltItem', 'changeBeltItemTo'):
            if name == 'removeItemsFromBelt':
                emit('clearBelt', pos=args[0])
            else:
                emit('editSprite', id=args[0], **({'locked': bool(args[1])} if name == 'stallBeltItem' else {'item': args[1]}))
        elif name in ('modifyEntity', 'modifyEntities'):
            kind = str(args[0])
            links = [args[0]] if name == 'modifyEntity' else [link for link, group in scene.entities.items()
                     if (kind == 'itementity' and group == 'createItemEntity') or kind == group.lower()]
            if not links and kind not in ('superglueentity', 'itementity'):
                scene.missing.add('world.' + name + '.' + kind)
            if name == 'modifyEntities' and kind == 'itementity' and getattr(args[1], 'method_name', None) == 'discard':
                emit('clearItemEntities')
                return None
            for link in links:
                target = Target(scene, 'entity', {})
                args[1](target)
                if target.data:
                    emit('editSprite', id=link, **target.data)
        elif name in ('incrementBlockBreakingProgress', 'propagatePipeChange', 'flapFunnel', 'flashDisplayLink'):
            effect = {'incrementBlockBreakingProgress': 'debris', 'propagatePipeChange': 'fluid', 'flapFunnel': 'transfer',
                      'flashDisplayLink': 'redstone'}[name]
            emit('effect', effect=effect, pos=args[0])
        elif name in ('movePulley', 'moveDeployer', 'rotateBearing', 'animateBogey'):
            emit('part', pos=args[0], part=name, delta=args[1], duration=args[2])
        elif name == 'instructArm':
            emit('blockData', pos=args[0], data={'armInstruction': {'phase': str(args[1]), 'item': args[2], 'index': args[3]}})
        elif name == 'connectCrafterInvs':
            emit('crafterLink', pos=args[0], other=args[1])
        elif name == 'modifyBlockEntity':
            target = Target(scene, 'blockEntity', {'pos': args[0]})
            args[2](target)
            block_data = target.data.copy()
            block_data.pop('pos')
            if block_data:
                emit('blockData', pos=args[0], data=block_data)
        elif name == 'modifyBlockEntityNBT':
            for pos in sorted(selection(args[0]) & scene.blocks.keys()):
                nbt = {}
                args[2](nbt)
                if nbt:
                    emit('blockData', pos=pos, data={key: value for key, value in nbt.items()
                                                    if isinstance(value, (int, str, bool, float))})
                if any(not isinstance(value, (int, str, bool, float)) for value in nbt.values()):
                    scene.missing.add('world.modifyBlockEntityNBT')
        elif name == 'setCraftingResult':
            emit('blockData', pos=args[0], data={'displayItem': args[1]})
        elif name == 'setFilterData':
            for pos in sorted(selection(args[0]) & scene.blocks.keys()):
                emit('blockData', pos=pos, data={'filter': args[-1]})
        elif name == 'toggleControls':
            scene.replace(selection(args[0]), lambda st: st.invoke('cycle', [Symbol('VIRTUAL')]))
        elif name in ('animateTrainStation', 'changeSignalState', 'setDisplayBoardText', 'dyeDisplayBoard'):
            field = {'animateTrainStation': 'stationFlag', 'changeSignalState': 'signal',
                     'setDisplayBoardText': 'displayText', 'dyeDisplayBoard': 'displayColor'}[name]
            emit('blockData', pos=args[0], data={field: str(args[-1]) if len(args) > 1 else True})
        elif name == 'getHolderLookupProvider':
            return Spec('HolderLookup', [])
        else:
            raise Unsupported(name)
        return None

    def overlay(self, name, args):
        scene = self.scene
        if name in ('showText', 'showOutlineWithText'):
            caption = Caption(scene, 'text', args[-1])
            if name == 'showOutlineWithText':
                region = selection(args[0])
                self.outline('WHITE', region, args[-1])
                if region:
                    caption.event['point'] = tuple((min(p[i] for p in region) + max(p[i] for p in region) + 1) / 2 for i in range(3))
            return caption
        if name == 'showControls':
            return Caption(scene, 'control', args[2], args[0], args[1])
        if name in ('showLine', 'showBigLine'):
            scene.emit('outline', color=str(args[0]).upper(), lines=[args[1:3]], duration=args[3])
        elif name == 'showOutline':
            self.outline(str(args[0]).upper(), selection(args[2]), args[3])
        elif name == 'chaseBoundingBoxOutline':
            box = args[2]
            scene.emit('outline', color=str(args[0]).upper(), box=[box.low, box.high], duration=args[3])
        elif name in ('showCenteredScrollInput', 'showRepeaterScrollInput', 'showFilterSlotInput', 'showScrollInput'):
            Caption(scene, 'control', args[-1], offset(args[0], (.5, .5, .5))).event.update(
                scroll=name != 'showFilterSlotInput', rightClick=name == 'showFilterSlotInput')
        else:
            raise Unsupported(name)
        return None

    def outline(self, color, region, duration):
        if region:
            self.scene.emit('outline', color=color, box=[[min(p[i] for p in region) for i in range(3)],
                [max(p[i] for p in region) + 1 for i in range(3)]], duration=duration)

    def effects(self, name, args):
        types = {'indicateRedstone': 'redstone', 'indicateSuccess': 'success', 'rotationDirectionIndicator': 'direction',
                 'rotationSpeedIndicator': 'speed', 'superGlue': 'glue', 'emitParticles': 'particle'}
        if name in types:
            self.scene.emit('effect', effect=types[name], pos=args[0])
        elif name in ('simpleParticleEmitter', 'particleEmitterWithinBlockSpace', 'createRedstoneParticles'):
            return Spec(name, args)
        else:
            raise Unsupported(name)
        return None

    def special(self, name, args):
        scene = self.scene
        if args and id(args[0]) in scene.element_links:
            args = [scene.element_links[id(args[0])], *args[1:]]
        if name in ('createBirb', 'createCart', 'birbOnTurntable', 'birbOnSpinnyShaft'):
            cart = name == 'createCart'
            pos = offset(args[0], (.5, 1 if name == 'birbOnSpinnyShaft' else .5, .5)) if name.startswith('birbOn') else args[0]
            return scene.entity('minecart' if cart else 'parrot', pos, yaw=args[1] if cart else 0,
                                ride=args[0] if name.startswith('birbOn') else None, fade=10)
        if name in ('conductorBirb', 'changeBirbPose'):
            if name == 'conductorBirb':
                scene.emit('editSprite', id=args[0], conductor=args[1])
            else:
                scene.emit('editSprite', id=args[0], flap=True)
            return None
        if name in ('moveParrot', 'moveCart'):
            scene.emit('moveSprite', id=args[0], delta=args[1], duration=args[2])
        elif name in ('rotateParrot', 'rotateCart'):
            scene.emit('rotateSprite', id=args[0], delta=args[2] if name == 'rotateParrot' else args[1], duration=args[-1])
        elif name == 'hideElement':
            scene.emit('editSprite', id=args[0], hide=True)
        elif name == 'movePointOfInterest':
            scene.emit('focus', point=args[0])
        else:
            raise Unsupported(name)
        return None
