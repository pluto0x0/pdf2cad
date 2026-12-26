"""Python syntax for CAD plans. Parse data only, inside the sketch worker."""
import ast
import math
import operator
import re
from dataclasses import dataclass

from sketch import number, require

SOURCES = dict(dim='printed', derived='derived', meas='vector', est='estimate')
MATH = dict(sin=lambda a: math.sin(math.radians(a)), cos=lambda a: math.cos(math.radians(a)),
            sqrt=math.sqrt, abs=abs, min=min, max=max)
BINARY = {ast.Add:operator.add, ast.Sub:operator.sub, ast.Mult:operator.mul,
          ast.Div:operator.truediv, ast.Mod:operator.mod, ast.FloorDiv:operator.floordiv}
TEST = {ast.Eq:operator.eq, ast.NotEq:operator.ne, ast.Lt:operator.lt,
        ast.LtE:operator.le, ast.Gt:operator.gt, ast.GtE:operator.ge}
ALLOWED = (ast.Module, ast.Assign, ast.Name, ast.Store, ast.Load, ast.Expr, ast.Call,
           ast.With, ast.withitem, ast.keyword, ast.FunctionDef, ast.arguments, ast.arg, ast.For, ast.If, ast.Compare,
           ast.Tuple, ast.List, ast.Attribute, ast.Constant, ast.BinOp, ast.UnaryOp,
           ast.UAdd, ast.USub, ast.In, ast.NotIn, *BINARY, *TEST)


@dataclass(frozen=True)
class Scalar:
    value: float
    key: str = ''
    deps: frozenset = frozenset()


def scalar(value, *args):
    return Scalar(number(value), '', frozenset().union(*(a.deps for a in args)))


def numeric(v):
    require(isinstance(v, Scalar), '这里需要数值。')
    return v.value


def literal(v):
    return v.key or ('%.12f' % numeric(v)).rstrip('0').rstrip('.') or '0'


@dataclass
class Feature:
    view: int
    points: dict
    op: object = None
    data: object = None


class Drawing:
    def __init__(self, overrides, arity):
        self.overrides = overrides
        self.arity = arity
        self.globals = {}
        self.functions = {}
        self.active = set()
        self.params = []
        self.ops = []
        self.used = set()
        self.remaining = 30000
        self.view = 0
        self.line = 1

    def step(self, node, cost=1):
        self.line = node.lineno
        self.step_budget(cost)

    def step_budget(self, cost):
        self.remaining -= cost
        require(self.remaining >= 0, '展开计算量过大。')

    def reserve(self, name):
        require(re.fullmatch('[a-zA-Z][a-zA-Z0-9_]{0,31}', name) and
                name not in self.functions and name not in self.arity and
                name not in SOURCES and name not in MATH and name not in ('loop','chain','range') and
                name not in {p['key'] for p in self.params}, '重复或保留名称 '+name[:32])

    def parameter(self, name, call):
        require(re.fullmatch('[A-Z][A-Z0-9]{0,15}',name) and name not in self.globals and
                len(self.params)<80, '参数名无效、重复或超过 80 个。')
        require(1<=len(call.args)<=3 and all(isinstance(a,ast.Constant) for a in call.args),
                '参数格式为 W=dim(100,"宽","原文")，数值必须是常量。')
        args = [a.value for a in call.args]
        if len(args)==1:
            args.append(name)
        if isinstance(args[0],str):
            args = self.dimension_ref(args)
        v,label,*evidence = args
        v = number(v)
        value = number(self.overrides.get(name,v))
        require(0<min(v,value) and max(v,value)<1e5 and isinstance(label,str) and
                (not evidence or isinstance(evidence[0],str)), '尺寸必须为正数，依据必须为文本。')
        self.params.append(dict(key=name,name=label,value=v,source=SOURCES[call.func.id],
                                evidence=evidence[0] if evidence else literal(scalar(v))))
        self.globals[name] = Scalar(value,name,frozenset([name]))

    def read(self, node, env):
        self.step(node)
        if isinstance(node,ast.Constant):
            if isinstance(node.value,str):
                require(re.fullmatch(r'(?:[LCAED]\d{1,3}|[Mm]\d{1,3}(?:\.\d+)?(?:[xX×]\d+(?:\.\d+)?)?)',node.value),'仅允许图纸编号或螺纹规格。')
                return node.value.replace('m','M').replace('X','x')
            return scalar(node.value)
        if isinstance(node,ast.Name):
            if node.id in env:
                return env[node.id]
            require(node.id in self.globals,'未定义变量 '+node.id[:32])
            return self.globals[node.id]
        if isinstance(node,ast.Attribute):
            obj = self.read(node.value,env)
            require(isinstance(obj,Feature) and obj.view==self.view and node.attr in obj.points,
                    '无此特征点或跨视图引用。')
            return obj.points[node.attr]
        if isinstance(node,(ast.Tuple,ast.List)):
            require(len(node.elts)<=300,'序列过长。')
            items = tuple(self.read(a,env) for a in node.elts)
            require(all(isinstance(a,Scalar) or (isinstance(a,tuple) and len(a)<=9 and
                        all(isinstance(b,Scalar) for b in a)) for a in items),'仅允许数值或坐标序列。')
            return items
        if isinstance(node,ast.UnaryOp):
            a = self.read(node.operand,env)
            return scalar(-numeric(a) if isinstance(node.op,ast.USub) else numeric(a),a)
        if isinstance(node,ast.BinOp):
            a,b = self.read(node.left,env), self.read(node.right,env)
            if isinstance(a,tuple) and isinstance(b,tuple):
                require(isinstance(node.op,(ast.Add,ast.Sub)),'点只支持加减。')
                return self.shift(a,b,1 if isinstance(node.op,ast.Add) else -1)
            return scalar(BINARY[type(node.op)](numeric(a),numeric(b)),a,b)
        if isinstance(node,ast.Call) and isinstance(node.func,ast.Name) and node.func.id in MATH:
            name = node.func.id
            args = [self.read(a,env) for a in node.args]
            require(2<=len(args)<=16 if name in ('min','max') else len(args)==1,'数学函数参数数量错误。')
            return scalar(MATH[name](*(numeric(a) for a in args)),*args)
        if isinstance(node,ast.Call):
            return self.expression_call(node,env)
        raise ValueError('表达式不受支持。')

    def control(self, a):
        value = numeric(a)
        self.used.update(a.deps)
        return value

    def sequence(self, node, env):
        if isinstance(node,ast.Call) and node.func.id=='range':
            args = [self.control(self.read(a,env)) for a in node.args]
            require(1<=len(args)<=3 and all(v.is_integer() for v in args),'range 需要整数。')
            seq = range(*map(int,args))
            require(len(seq)<=300,'单个循环超过 300 次。')
            self.step(node,len(seq))
            return tuple(map(scalar,seq))
        seq = self.read(node,env)
        require(type(seq)==tuple,'循环需要数值列表或 range。')
        return seq

    def condition(self, node, env):
        require(isinstance(node,ast.Compare) and len(node.ops)==1,'if 仅支持一次数值比较。')
        a = self.control(self.read(node.left,env))
        op = type(node.ops[0])
        b = node.comparators[0]
        if op in (ast.In,ast.NotIn):
            return (a in [self.control(x) for x in self.sequence(b,env)]) == (op==ast.In)
        return TEST[op](a,self.control(self.read(b,env)))

    def emit(self, name, args):
        if name in ('reuse','profile'):
            require(args and isinstance(args[0],str),'请用引号指定草稿编号。')
            prefix,args = args[:1],args[1:]
        else:
            prefix = []
        if name in ('dimX','dimY') and len(args) in (3,4):
            # Each witness point can be a named anchor or two coordinates.
            coords = []
            for a in args[:-1]:
                if isinstance(a,tuple):
                    require(len(a)==2 and len(coords) in (0,2),'需要完整的标注点。')
                    coords.extend(a)
                else:
                    coords.append(a)
            args = [*coords,args[-1]]
        if name in ('loop','chain') and args and isinstance(args[0],tuple):
            require(all(isinstance(a,tuple) and len(a) in (2,3) for a in args),'轮廓需要 (x,y,扫角) 序列。')
            args = [v for a in args for v in (*a,scalar(0))[:3]]
        if name=='box' and len(args) in (4,5,6):
            if len(args)==5:
                args.append(args[4])
            args.extend([scalar(0)]*(8-len(args)))
        if name.startswith('thread') and 1<=self.arity[name]-len(args)<=2:
            args.extend([scalar(0)]*(self.arity[name]-len(args)))
        require((6<=len(args)<=900 and len(args)%3==0) if name in ('loop','chain')
                else len(prefix)+len(args)==self.arity[name],name+' 的参数数量错误。')
        require(len(self.ops)<500,'最多展开 500 条绘图指令。')
        for a in args:
            numeric(a)
        if name.startswith('thread'):
            major = args[dict(threadHole=2,threadGrid=6,threadPolar=3)[name]]
            require(all(not a.deps or a.key for a in (major,*args[-2:])),
                    '螺纹规格请直接引用尺寸参数，不能用派生表达式。')
        if name not in ('dimX','dimY'):
            for a in args:
                self.used.update(a.deps)
        self.step_budget(len(args))
        self.ops.append(dict(tool=name,args=prefix+[literal(a) for a in args]))
        if name=='view':
            self.view += 1

    def invoke(self, name, args):
        if name in self.functions:
            params,body = self.functions[name]
            require(len(args)==len(params) and name not in self.active and len(self.active)<8,
                    '组合特征参数错误、递归或嵌套过深。')
            self.active.add(name)
            self.block(body,dict(zip(params,args)))
            self.active.remove(name)
            return
        require(name in self.arity or name in ('chain','loop'),'未知工具 '+name[:32])
        return self.emit(name,args)

    def bind(self, target, value, env):
        if isinstance(target,ast.Tuple):
            require(type(value)==tuple and len(target.elts)==len(value),'元组长度不匹配。')
            for item,v in zip(target.elts,value):
                self.bind(item,v,env)
            return
        require(isinstance(target,ast.Name) and value is not None,'仅可给变量赋值。')
        self.reserve(target.id)
        env[target.id] = value

    def block(self, body, env, top=False):
        for node in body:
            self.step(node)
            if isinstance(node,ast.FunctionDef) and top:
                self.reserve(node.name)
                require(node.name not in self.builtins,'不能重定义内置特征。')
                a = node.args
                params = [x.arg for x in a.args]
                require(not (node.decorator_list or node.returns or getattr(node,'type_params',None) or a.posonlyargs or
                             a.kwonlyargs or a.vararg or a.kwarg or a.defaults or any(x.annotation for x in a.args))
                        and len(set(params))==len(params)<=16,'组合特征只支持简单的位置参数。')
                for k in params:
                    self.reserve(k)
                self.functions[node.name] = params,node.body
            elif isinstance(node,ast.Assign) and len(node.targets)==1:
                target,v = node.targets[0],node.value
                if isinstance(v,ast.Call) and isinstance(v.func,ast.Name) and v.func.id in SOURCES:
                    require(top and isinstance(target,ast.Name),'请在顶层声明尺寸。')
                    self.reserve(target.id)
                    self.parameter(target.id,v)
                else:
                    value = self.command(v,env) if isinstance(v,ast.Call) and (isinstance(v.func,ast.Attribute) or v.func.id not in MATH) else self.read(v,env)
                    self.bind(target,value,env)
            elif isinstance(node,ast.Expr) and isinstance(node.value,ast.Call):
                self.command(node.value,env)
            elif isinstance(node,ast.For) and not node.orelse:
                for item in self.sequence(node.iter,env):
                    self.step(node)
                    self.bind(node.target,item,env)
                    self.block(node.body,env)
            elif isinstance(node,ast.With):
                self.context(node,env)
            elif isinstance(node,ast.If):
                self.block(node.body if self.condition(node.test,env) else node.orelse,env)
            else:
                raise ValueError('不支持的语句。')


def expand(plan, overrides, arity, model=None):
    code = plan['program']
    require(isinstance(code,str) and 0<len(code)<=24000, '指令文本为空或过长。')
    from cad_features import Features, CALLS, ATTRS, METHODS, KEYWORDS
    d = Features(overrides,arity,model or {},plan)
    try:
        tree = ast.parse(code)
        calls = set(arity) | set(SOURCES) | set(MATH) | CALLS | {'range','loop','chain'}
        calls.update(n.name for n in tree.body if isinstance(n,ast.FunctionDef))
        stack = [(tree,0)]
        count = 0
        while stack:
            node,depth = stack.pop()
            count += 1
            d.line = getattr(node,'lineno',1)
            require(count<=6000 and depth<=36 and isinstance(node,ALLOWED),'语法不受支持或程序过于复杂。')
            if isinstance(node,ast.Call):
                name = node.func.id if isinstance(node.func,ast.Name) else None
                require(name in calls or (isinstance(node.func,ast.Attribute) and node.func.attr in METHODS),
                        '只允许已定义的绘图和数学函数。')
                keys = [k.arg for k in node.keywords]
                require(not keys or (len(set(keys))==len(keys) and set(keys)<=KEYWORDS.get(
                        name or node.func.attr,set())), '无效或重复的命名参数。')
            if isinstance(node,ast.Attribute):
                require(node.attr in ATTRS,'不允许此属性。')
            stack.extend((c,depth+1) for c in ast.iter_child_nodes(node))
        d.block(tree.body,d.globals,True)
        d.finish()
        if d.solutions:
            d = Features(overrides,arity,model or {},plan,d.solutions)
            d.block(tree.body,d.globals,True)
            d.finish()
    except SyntaxError as exc:
        raise ValueError(f'DSL 第 {exc.lineno} 行语法错误：{exc.msg}') from None
    except (RecursionError,ArithmeticError,ValueError,TypeError,IndexError,KeyError,AttributeError) as exc:
        raise ValueError(f'DSL 第 {d.line} 行：{exc}') from None
    # Inactive branches may need a different draft on the next parameter edit.
    refs = {n.value for n in ast.walk(tree) if isinstance(n,ast.Constant) and
            isinstance(n.value,str) and re.fullmatch('L[0-9]{1,3}',n.value)}
    return dict(plan,params=d.params,ops=d.ops,features=d.history,checks=d.checks),d.used,refs
