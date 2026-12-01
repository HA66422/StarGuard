# -*- coding: utf-8 -*-
"""极速环道 · 车模生成器（Blender 5.3 / bpy）

用法：
    "C:\\Blender\\blender.exe" -b --factory-startup -P build_car.py

四款车逐台建模 → assets/car_<id>.glb + assets/meta.json（车轮位置/半径）
          → tools/blender/preview/<id>_*.png（5 个视角预览）

建模思路：车身是一串「超椭圆截面」沿 x 捋出来的 loft。
    BODY = [(x, 半宽, 底高, 顶高), ...]   ← 侧视轮廓 + 平面宽度都写在这张表里
    NEXP 越大截面越方（肩线越硬），越小越圆。
座舱玻璃是另一串 loft（CAB），盖在腰线上方。
所有贴片（侧裙、侧进气口）都用 flank_y()/top_z() 反解曲面，避免浮在车身外。

坐标约定（在 Blender 里）：X = 车头方向，Y = 左侧，Z = 向上。
导出用 export_yup=True，正好映射成游戏的 +x 车头 / +y 上 / +z 右，运行时不用转轴。
"""
import bpy, bmesh, math, os, json
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
ASSETS = os.path.join(ROOT, "assets")
PREVIEW = os.path.join(HERE, "preview")
os.makedirs(ASSETS, exist_ok=True)
os.makedirs(PREVIEW, exist_ok=True)
TAU = math.pi * 2

# 顶点色（导出 GLB 时不做色彩空间转换，直接就是着色器里的线性值）
C = {
    "body":   (0.880, 0.890, 0.910, 1.0),   # 近白，游戏里乘 u_tint 染成车队颜色
    "glass":  (0.360, 0.450, 0.560, 1.0),   # 浅蓝灰玻璃（原来近黑，用户要求调亮）
    "trim":   (0.032, 0.036, 0.044, 1.0),
    "lamp":   (0.930, 0.950, 1.000, 1.0),
    "tail":   (0.820, 0.055, 0.070, 1.0),
    "metal":  (0.330, 0.350, 0.380, 1.0),
    "accent": (0.880, 0.300, 0.110, 1.0),
    "tire":   (0.048, 0.048, 0.052, 1.0),
    "rim":    (0.580, 0.610, 0.660, 1.0),
}

S = {}          # 当前正在生成的车（build_one 时填入 spec）


# =====================================================================
# 网格累积器
# =====================================================================
class B:
    def __init__(self):
        self.v = []
        self.f = []

    def add(self, verts, faces):
        o = len(self.v)
        self.v.extend([tuple(p) for p in verts])
        self.f.extend([tuple(o + i for i in face) for face in faces])

    def box(self, x0, x1, y0, y1, z0, z1):
        self.add([(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
                  (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)],
                 [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])

    def loft(self, rings, cap0=True, cap1=True):
        n = len(rings[0])
        v = [p for r in rings for p in r]
        f = []
        for i in range(len(rings) - 1):
            a, b = i * n, (i + 1) * n
            for j in range(n):
                k = (j + 1) % n
                f.append((a + j, a + k, b + k, b + j))
        if cap0:
            f.append(tuple(range(n - 1, -1, -1)))
        if cap1:
            o = (len(rings) - 1) * n
            f.append(tuple(o + j for j in range(n)))
        self.add(v, f)

    def strip(self, rings):
        """把一串「开放」截面（不首尾相连）连成一条曲面，用于车顶盖板这类开口面片"""
        n = len(rings[0])
        v = [p for r in rings for p in r]
        f = []
        for i in range(len(rings) - 1):
            a, b = i * n, (i + 1) * n
            for j in range(n - 1):
                f.append((a + j, a + j + 1, b + j + 1, b + j))
        self.add(v, f)

    def ring(self, y, r0, r1, segs=26, center=(0, 0, 0)):
        """沿 Y 轴的平垫圈（真正的环，不是带盖的圆盘）"""
        v = []
        for r in (r0, r1):
            for i in range(segs):
                a = TAU * i / segs
                v.append((center[0] + math.cos(a) * r, y, center[2] + math.sin(a) * r))
        f = []
        for i in range(segs):
            j = (i + 1) % segs
            f.append((i, j, segs + j, segs + i))
        self.add(v, f)

    def cyl(self, axis, c0, c1, r0, r1, segs=20, caps=True, center=(0, 0, 0)):
        rings = []
        for c, r in ((c0, r0), (c1, r1)):
            ring = []
            for i in range(segs):
                a = TAU * i / segs
                ca, sa = math.cos(a) * r, math.sin(a) * r
                if axis == 'x':
                    p = (c, center[1] + ca, center[2] + sa)
                elif axis == 'y':
                    p = (center[0] + ca, c, center[2] + sa)
                else:
                    p = (center[0] + ca, center[1] + sa, c)
                ring.append(p)
            rings.append(ring)
        self.loft(rings, caps, caps)


def make_obj(name, verts, faces, color, smooth=False):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate(verbose=False)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    ca = me.color_attributes.new(name="Col", type='FLOAT_COLOR', domain='CORNER')
    for d in ca.data:
        d.color = color
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def preview_mat(name, rough=0.30, metal=0.10):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return m


# =====================================================================
# 车身曲面查询
# =====================================================================
def body_at(x):
    BD = S["body"]
    if x <= BD[0][0]:
        return BD[0][1:]
    if x >= BD[-1][0]:
        return BD[-1][1:]
    for i in range(len(BD) - 1):
        x0, w0, b0, t0 = BD[i]
        x1, w1, b1, t1 = BD[i + 1]
        if x0 <= x <= x1:
            f = (x - x0) / (x1 - x0)
            return (w0 + (w1 - w0) * f, b0 + (b1 - b0) * f, t0 + (t1 - t0) * f)
    return BD[-1][1:]


def body_section(x, npts=None):
    npts = npts or S.get("npts", 24)
    n = S["nexp"]
    w, zb, zt = body_at(x)
    zc = (zb + zt) * 0.5
    h = max(1e-4, (zt - zb) * 0.5)
    pts = []
    for i in range(npts):
        a = TAU * i / npts
        ca, sa = math.cos(a), math.sin(a)
        y = w * (abs(ca) ** (2.0 / n)) * (1 if ca >= 0 else -1)
        z = zc + h * (abs(sa) ** (2.0 / n)) * (1 if sa >= 0 else -1)
        pts.append((x, y, z))
    return pts


def flank_y(x, z):
    """给定 x,z，反解车身侧面的 y（用来把贴片压在内表面）"""
    n = S["nexp"]
    w, zb, zt = body_at(x)
    zc = (zb + zt) * 0.5
    h = max(1e-4, (zt - zb) * 0.5)
    t = min(1.0, abs((z - zc) / h))
    return w * (max(0.0, 1.0 - t ** n) ** (1.0 / n))


def top_z(x, y):
    """给定 x,y，反解车身顶面高度"""
    n = S["nexp"]
    w, zb, zt = body_at(x)
    zc = (zb + zt) * 0.5
    h = max(1e-4, (zt - zb) * 0.5)
    t = min(1.0, abs(y) / max(1e-6, w))
    return zc + h * (max(0.0, 1.0 - t ** n) ** (1.0 / n))


def flank_strip(b, x0, x1, z0, z1, out=0.012, depth=0.030, n=8, side=1):
    """沿车身侧面生成一条贴合曲面的板（侧裙、侧进气口都用它）"""
    rings = []
    for i in range(n + 1):
        x = x0 + (x1 - x0) * i / n
        ya = flank_y(x, z0)
        yb = flank_y(x, z1)
        rings.append([
            (x, side * (ya + out), z0),
            (x, side * (yb + out), z1),
            (x, side * (yb - depth), z1),
            (x, side * (ya - depth), z0),
        ])
    b.loft(rings, True, True)


def cab_section(x, w, zb, zt):
    d = zt - zb
    return [
        (x, -w, zb),
        (x, -w * 0.972, zb + d * 0.44),
        (x, -w * 0.90, zb + d * 0.78),
        (x, -w * 0.64, zb + d * 0.95),
        (x, -w * 0.22, zb + d),
        (x, w * 0.22, zb + d),
        (x, w * 0.64, zb + d * 0.95),
        (x, w * 0.90, zb + d * 0.78),
        (x, w * 0.972, zb + d * 0.44),
        (x, w, zb),
    ]


def cab_section_flat(x, w, zb, zt):
    """直壁座舱截面：侧面竖直（不是弧面），上沿收一道圆角，顶面平。
    参考家用掀背车/肌肉车：侧窗是一整块近乎竖直的玻璃，只有车顶两侧有圆角过渡。
    """
    d = zt - zb
    return [
        (x, -w, zb),
        (x, -w, zb + d * 0.70),
        (x, -w * 0.985, zb + d * 0.885),
        (x, -w * 0.905, zb + d * 0.962),
        (x, -w * 0.760, zb + d * 0.994),
        (x, -w * 0.560, zb + d),
        (x, -w * 0.180, zb + d),
        (x, w * 0.180, zb + d),
        (x, w * 0.560, zb + d),
        (x, w * 0.760, zb + d * 0.994),
        (x, w * 0.905, zb + d * 0.962),
        (x, w * 0.985, zb + d * 0.885),
        (x, w, zb + d * 0.70),
        (x, w, zb),
    ]


# =====================================================================
# 各部件
# =====================================================================
def build_body():
    b = B()
    BD = S["body"]
    xs = [s[0] for s in BD]
    fine = []
    for i in range(len(xs) - 1):
        for k in range(3):
            fine.append(xs[i] + (xs[i + 1] - xs[i]) * k / 3.0)
    fine.append(xs[-1])
    b.loft([body_section(x) for x in fine])
    return b


def build_glass():
    b = B()
    fn = cab_section_flat if S.get("cab_flat") else cab_section
    b.loft([fn(*s) for s in S["cab"]])
    return b


def build_roof_flat():
    """直壁座舱的车顶盖板：从车窗上沿（drip rail）罩过整个车顶，车身色。
    只覆盖 cab[1:-1] 这一段，所以前风挡/后窗仍然是玻璃。"""
    b = B()
    rings = []
    for (x, w, zb, zt) in S["cab"][1:-1]:
        d = zt - zb
        rings.append([
            (x, -w * 0.998, zb + d * 0.858),
            (x, -w * 0.992, zb + d * 0.950),
            (x, -w * 0.912, zb + d * 0.968),
            (x, -w * 0.768, zb + d * 1.000),
            (x, -w * 0.560, zb + d * 1.006),
            (x, w * 0.560, zb + d * 1.006),
            (x, w * 0.768, zb + d * 1.000),
            (x, w * 0.912, zb + d * 0.968),
            (x, w * 0.992, zb + d * 0.950),
            (x, w * 0.998, zb + d * 0.858),
        ])
    b.strip(rings)
    return b


def build_roof():
    """座舱顶上那块车身色盖板（玻璃顶两侧留出来）"""
    if S.get("cab_flat"):
        return build_roof_flat()
    b = B()
    f0, f1 = S.get("roof_frac", (0.66, 0.30))
    rings = []
    for (x, w, zb, zt) in S["cab"][1:-1]:
        rings.append([(x, -w * f0, zt + 0.006), (x, -w * f1, zt + 0.012),
                      (x, w * f1, zt + 0.012), (x, w * f0, zt + 0.006)])
    b.loft(rings)
    return b


def add_boxes(b, boxes):
    for (x0, x1, y0, y1, z0, z1) in boxes:
        b.box(min(x0, x1), max(x0, x1), min(y0, y1), max(y0, y1), min(z0, z1), max(z0, z1))


def add_cyls_x(b, cyls):
    """朝 +x 的圆柱（灯碗/圆形大灯），center 用 (0, y, z)"""
    for (x0, x1, y, z, r, segs) in cyls:
        b.cyl('x', min(x0, x1), max(x0, x1), r, r, segs=segs, caps=True, center=(0, y, z))


def build_trim():
    b = B()
    add_boxes(b, S.get("trim", []))
    add_cyls_x(b, S.get("trim_cyl", []))
    for (x0, x1, z0, z1, out, depth, n) in S.get("skirt", []):
        for s in (-1, 1):
            flank_strip(b, x0, x1, z0, z1, out=out, depth=depth, n=n, side=s)
    # 后视镜支臂（贴着腰线长出来）
    for mx in S.get("mirror_x", []):
        for s in (-1, 1):
            yy = flank_y(mx, 0.845)
            b.box(mx - 0.043, mx + 0.042, s * (yy - 0.010), s * (yy + 0.075), 0.800, 0.845)
    return b


def build_sidevents():
    b = B()
    for (x0, x1, z0, z1, out, depth, n) in S.get("vent", []):
        for s in (-1, 1):
            flank_strip(b, x0, x1, z0, z1, out=out, depth=depth, n=n, side=s)
    return b


def build_lamp():
    b = B()
    add_boxes(b, S.get("lamp", []))
    add_cyls_x(b, S.get("lamp_cyl", []))
    return b


def build_tail():
    b = B()
    add_boxes(b, S.get("tail", []))
    return b


def build_bumper():
    """车身色的下包围（和车身同色，不参与 trim 的深色）"""
    b = B()
    add_boxes(b, S.get("bumper", []))
    return b


def build_metal():
    b = B()
    add_boxes(b, S.get("metal_box", []))
    add_cyls_x(b, S.get("metal_cyl", []))
    for c in S.get("exhaust", []):
        b.cyl('x', c[0], c[1], c[2], c[2] * 1.06, segs=12, center=(0, c[3], c[4]))
    return b


def build_accent():
    b = B()
    add_boxes(b, S.get("accent", []))
    # 后视镜外壳
    for mx in S.get("mirror_x", []):
        for s in (-1, 1):
            yy = flank_y(mx, 0.845)
            b.box(mx - 0.098, mx + 0.032, s * (yy + 0.020), s * (yy + 0.115), 0.822, 0.900)
    # 卡钳（跟着该轴的轮距走，藏在轮辋里面）
    if S.get("caliper", True):
        for x in S["wheel_x"]:
            wy = S["wheel_y_f"] if x > 0 else S["wheel_y_r"]
            for s in (-1, 1):
                b.box(x - 0.080, x + 0.080, s * (wy - 0.118), s * (wy - 0.060),
                      S["wheel_z"] + 0.090, S["wheel_z"] + 0.215)
    return b


def wheel_parts():
    """轮胎 + 轮辋 + 刹车盘（都沿 Y 轴摆，中心在原点）"""
    R = S["wheel_r"]
    HW = S.get("wheel_hw", 0.132)
    RI = S.get("rim_r", 0.238)
    bore = RI + 0.058

    tire = B()
    tire.cyl('y', -HW, HW, bore, bore, segs=26, caps=False)
    tire.cyl('y', -HW, -HW + 0.030, bore, R, segs=26, caps=False)
    tire.cyl('y', HW - 0.030, HW, bore, R, segs=26, caps=False)
    tire.cyl('y', -HW + 0.030, HW - 0.030, R, R, segs=26, caps=False)

    rim = B()
    # 轮辋内桶做得短一点，让辐条露出来（否则从侧面看是一张白盘）
    rim.cyl('y', -0.094, 0.094, RI + 0.006, RI + 0.006, segs=26, caps=False)
    spokes = S.get("spokes", 5)
    for i in range(spokes):
        a = TAU * i / spokes + 0.35
        ca, sa = math.cos(a), math.sin(a)
        r0, r1, hw = 0.068, RI, 0.030
        quad = [(r0, -hw), (r1, -hw), (r1, hw), (r0, hw)]
        v = []
        for y in (-0.124, 0.124):
            for (r, w) in quad:
                v.append((ca * r - sa * w, y, sa * r + ca * w))
        rim.add(v, [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)])
    rim.cyl('y', -0.128, 0.128, 0.074, 0.074, segs=16, caps=True)
    rim.ring(-0.126, RI - 0.006, RI + 0.010)
    rim.ring(0.126, RI - 0.006, RI + 0.010)

    disc = B()
    disc.cyl('y', -0.062, 0.062, RI - 0.052, RI - 0.052, segs=20, caps=True)
    return tire, rim, disc


# =====================================================================
# 一台车
# =====================================================================
def flush_cab(spec, drop=0.105, inset=0.988):
    """把座舱（玻璃）两侧加宽到与车身同宽：
    每段的底环压到车身肩线下方 drop 处，半宽取该高度处车身侧面的 y * inset。
    这样玻璃从车身侧面「长出来」，侧窗与车体齐平，而不是骑在车顶上的窄舱盖。
    """
    out = []
    for (x, w, zb, zt) in spec["cab"]:
        bzt = body_at(x)[2]
        zb2 = min(zb, bzt - drop)
        w2 = max(w, flank_y(x, zb2) * inset)
        out.append((x, w2, zb2, zt))
    spec["cab"] = out


def build_one(name, spec):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    S.clear()
    S.update(spec)

    # 轮距自动对齐：轮胎外缘必须收进翼子板里 30mm，否则看起来像把轮子挂在车壳外面
    # （前/后轴分别算，因为车身宽度沿 x 变化）
    thw = S.get("wheel_hw", 0.132)
    S["wheel_y_f"] = round(body_at(S["wheel_x"][0])[0] - thw - 0.030, 4)
    S["wheel_y_r"] = round(body_at(S["wheel_x"][1])[0] - thw - 0.030, 4)
    S["wheel_y"] = S["wheel_y_f"]

    # 掀背钢炮 / 老式肌肉车：座舱两侧与车体同宽（用户要求取消「中置窄舱」）
    if S.get("cab_flush"):
        flush_cab(S)
        spec["cab"] = S["cab"]

    # 座舱加高：中间抬 r，两端保持贴住车身（正弦过渡，不会让风挡根部悬空）
    if S.get("cab_raise"):
        r = S["cab_raise"]
        cab = S["cab"]
        n = len(cab)
        spec["cab"] = [(x, w, zb, zt + r * (math.sin(math.pi * i / (n - 1)) ** 0.55))
                       for i, (x, w, zb, zt) in enumerate(cab)]
        S["cab"] = spec["cab"]

    parts = {}

    bb = build_body()
    body_ob = make_obj("body", bb.v, bb.f, C["body"])

    cutters = []
    for x in S["wheel_x"]:
        for s in (-1, 1):
            cb = B()
            cb.cyl('y', s * S.get("arch_y0", 0.40), s * 1.40, S["arch_r"], S["arch_r"],
                   segs=26, caps=True, center=(x, 0, S["wheel_z"]))
            cutters.append(make_obj("cut", cb.v, cb.f, C["trim"]))
    bpy.context.view_layer.objects.active = body_ob
    body_ob.select_set(True)
    for co in cutters:
        mod = body_ob.modifiers.new("cut", 'BOOLEAN')
        mod.operation = 'DIFFERENCE'
        mod.solver = 'EXACT'
        mod.object = co
        bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.data.objects.remove(co, do_unlink=True)
    parts["body"] = body_ob

    for pname, builder, color, smooth in (
        ("glass", build_glass, C["glass"], True),
        ("roof", build_roof, C["body"], True),
        ("trim", build_trim, C["trim"], False),
        ("vent", build_sidevents, C["trim"], False),
        ("lamp", build_lamp, C["lamp"], False),
        ("tail", build_tail, C["tail"], False),
        ("metal", build_metal, C["metal"], False),
        ("accent", build_accent, C["accent"], False),
        ("bumper", build_bumper, C["body"], False),
    ):
        color = spec.get("colors", {}).get(pname, color)
        b = builder()
        if not b.v:
            continue
        parts[pname] = make_obj(pname, b.v, b.f, color, smooth)

    tire, rim, disc = wheel_parts()
    t = make_obj("w0", tire.v, tire.f, C["tire"], True)
    r = make_obj("r0", rim.v, rim.f, C["rim"], False)
    d = make_obj("d0", disc.v, disc.f, C["metal"], True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in (t, r, d):
        o.select_set(True)
    bpy.context.view_layer.objects.active = t
    bpy.ops.object.join()
    t.name = "wheel"
    t.data.name = "wheel"
    parts["wheel"] = t

    for pname, ob in parts.items():
        ob.data.materials.append(preview_mat("pv_" + pname))

    total = sum(len(o.data.polygons) for o in parts.values())
    print("[%s] polys=%d parts=%d" % (name, total, len(parts)))
    for pname, ob in parts.items():
        print("   PART %-8s polys=%5d" % (pname, len(ob.data.polygons)))

    glb = os.path.join(ASSETS, "car_%s.glb" % name)
    bpy.ops.object.select_all(action='DESELECT')
    for ob in parts.values():
        ob.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=glb, export_format='GLB', export_apply=True, export_yup=True,
        export_normals=False, export_vertex_color='ACTIVE', export_materials='EXPORT',
        export_texcoords=False, export_cameras=False, export_lights=False, use_selection=True)
    print("[%s] GLB %d bytes -> %s" % (name, os.path.getsize(glb), os.path.basename(glb)))

    # 预览：把四个轮子摆上去
    for x in S["wheel_x"]:
        wy = S["wheel_y_f"] if x > 0 else S["wheel_y_r"]
        for s in (-1, 1):
            w = parts["wheel"].copy()
            bpy.context.collection.objects.link(w)
            w.location = (x, s * wy, S["wheel_z"])

    render_previews(name, S)
    return total


def render_previews(name, spec):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 28
    sc.render.resolution_x = 680
    sc.render.resolution_y = 420
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.36, 0.48, 0.60, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    sc.world = world

    bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0.001))
    gp = bpy.context.object
    gp.data.materials.append(preview_mat("pv_ground", rough=0.5, metal=0.0))

    sun_d = bpy.data.lights.new("Sun", 'SUN')
    sun_d.energy = 4.4
    sun_d.angle = math.radians(4)
    sun = bpy.data.objects.new("Sun", sun_d)
    bpy.context.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(46), 0, math.radians(40))

    fill_d = bpy.data.lights.new("Fill", 'AREA')
    fill_d.energy = 700
    fill_d.size = 8
    fill = bpy.data.objects.new("Fill", fill_d)
    bpy.context.collection.objects.link(fill)
    fill.location = (2.5, -6.0, 3.0)
    fill.rotation_euler = (math.radians(62), 0, math.radians(-160))

    L = spec["body"][-1][0] - spec["body"][0][0]
    k = L / 4.54
    zc = 0.62 * k

    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 42
    cam = bpy.data.objects.new("Cam", cam_d)
    bpy.context.collection.objects.link(cam)
    sc.camera = cam

    views = {
        "f34": ((4.9 * k, -6.3 * k, 2.05 * k), (0.05, 0.0, zc)),
        "r34": ((-5.4 * k, -5.7 * k, 2.15 * k), (0.05, 0.0, zc + 0.04)),
        "side": ((0.05, -9.0 * k, 1.15 * k), (0.05, 0.0, zc - 0.04)),
        "front": ((8.4 * k, -1.2 * k, 1.45 * k), (0.15, 0.0, zc - 0.04)),
        "nose": ((4.05 * k, -2.35 * k, 1.15 * k), (1.05, 0.0, zc * 0.78)),
        "rear": ((-8.2 * k, -1.0 * k, 1.60 * k), (-0.15, 0.0, zc)),
    }
    # 前轮特写：贴近用户截图的角度看轮眉与轮胎的关系
    if os.environ.get("CAR_WHEELVIEW"):
        wx = spec["wheel_x"][0]
        wz = spec["wheel_z"]
        wy = spec["wheel_y"]
        views = {"wheel": ((wx + 1.55, -(wy + 1.15), wz + 0.62), (wx, -wy * 0.55, wz + 0.06))}
    for tag, (loc, look) in views.items():
        cam.location = Vector(loc)
        cam.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(PREVIEW, "%s_%s.png" % (name, tag))
        bpy.ops.render.render(write_still=True)


# =====================================================================
# 四款车的参数
# =====================================================================
SPECS = {}

# ---------------------------------------------------------------- GT
# 前中置 GT：长机舱、短车尾、大尾翼。就是之前那台，作为基准。
SPECS["gt"] = {
    "body": [
        (-2.26, 0.882, 0.286, 0.858),
        (-2.16, 0.936, 0.176, 0.928),
        (-1.98, 0.964, 0.155, 0.962),
        (-1.72, 0.978, 0.150, 0.978),
        (-1.45, 0.980, 0.150, 0.986),
        (-1.12, 0.958, 0.150, 0.982),
        (-0.78, 0.922, 0.150, 0.962),
        (-0.40, 0.908, 0.150, 0.946),
        (0.02, 0.902, 0.150, 0.938),
        (0.42, 0.912, 0.150, 0.930),
        (0.82, 0.938, 0.150, 0.922),
        (1.16, 0.958, 0.150, 0.906),
        (1.48, 0.952, 0.155, 0.878),
        (1.78, 0.918, 0.168, 0.836),
        (2.02, 0.868, 0.190, 0.780),
        (2.18, 0.790, 0.220, 0.706),
        (2.28, 0.690, 0.255, 0.630),
    ],
    "nexp": 7.0,
    "cab": [
        (-1.18, 0.545, 0.930, 0.965),
        (-0.98, 0.585, 0.936, 1.072),
        (-0.72, 0.600, 0.941, 1.166),
        (-0.40, 0.598, 0.945, 1.208),
        (-0.06, 0.586, 0.945, 1.214),
        (0.26, 0.566, 0.941, 1.186),
        (0.52, 0.530, 0.934, 1.104),
        (0.70, 0.470, 0.927, 0.998),
    ],
    "wheel_x": (1.33, -1.31), "wheel_y": 0.815, "wheel_z": 0.352,
    "wheel_r": 0.352, "arch_r": 0.404,
    "mirror_x": [0.66],
    "trim": [
        (-2.30, -2.06, -0.74, 0.74, 0.160, 0.300),    # 后扩散器底板
        (-2.34, -2.10, -0.55, -0.49, 0.120, 0.290),
        (-2.34, -2.10, -0.20, -0.14, 0.120, 0.290),
        (-2.34, -2.10, 0.14, 0.20, 0.120, 0.290),
        (-2.34, -2.10, 0.49, 0.55, 0.120, 0.290),
    ],
    "skirt": [(-1.06, 1.10, 0.100, 0.190, 0.010, 0.045, 14)],
    "vent": [],   # 侧面黑色进气饰片已按用户要求去掉（保留底部长条侧裙）
    "lamp": [],
    "tail": [
        (-2.305, -2.20, -0.640, 0.640, 0.730, 0.808),
        (-2.30, -2.20, 0.415, 0.645, 0.606, 0.712),
        (-2.30, -2.20, -0.645, -0.415, 0.606, 0.712),
    ],
    "exhaust": [(-2.24, -2.38, 0.066, 0.26, 0.320), (-2.24, -2.38, 0.066, -0.26, 0.320)],
    "accent": [
        (-2.04, -1.82, -0.84, 0.84, 1.098, 1.140),     # 尾翼叶片
        (-2.02, -1.82, 0.845, 0.885, 1.010, 1.170),    # 尾翼端板（改高亮色，不再是黑块）
        (-2.02, -1.82, -0.885, -0.845, 1.010, 1.170),
        (-2.00, -1.88, 0.42, 0.50, 0.995, 1.100),      # 尾翼立柱
        (-2.00, -1.88, -0.50, -0.42, 0.995, 1.100),
        (-1.66, -1.30, -0.42, 0.42, 0.985, 1.004),     # 尾箱鸭尾
    ],
}

# ---------------------------------------------------------------- 楔形超跑
# 低趴、长尾、车头极薄、超大尾翼。蓝色那台的座驾。
SPECS["wedge"] = {
    "body": [
        (-2.34, 0.900, 0.300, 0.880),
        (-2.24, 0.968, 0.192, 0.936),
        (-2.04, 1.000, 0.160, 0.968),
        (-1.74, 1.012, 0.150, 0.958),
        (-1.40, 0.998, 0.150, 0.936),
        (-1.05, 0.972, 0.150, 0.912),
        (-0.70, 0.948, 0.145, 0.892),
        (-0.35, 0.940, 0.140, 0.878),
        (0.02, 0.942, 0.140, 0.868),
        (0.38, 0.954, 0.145, 0.856),
        (0.72, 0.970, 0.150, 0.836),
        (1.05, 0.982, 0.155, 0.800),
        (1.38, 0.970, 0.165, 0.752),
        (1.72, 0.932, 0.180, 0.700),
        (2.00, 0.872, 0.200, 0.648),
        (2.18, 0.782, 0.225, 0.596),
        (2.34, 0.664, 0.256, 0.542),
    ],
    "nexp": 9.0,
    "cab": [
        (-1.30, 0.520, 0.900, 0.928),
        (-1.10, 0.562, 0.906, 1.012),
        (-0.86, 0.580, 0.912, 1.064),
        (-0.56, 0.578, 0.912, 1.086),
        (-0.22, 0.568, 0.906, 1.090),
        (0.12, 0.548, 0.896, 1.062),
        (0.42, 0.502, 0.882, 1.002),
        (0.66, 0.432, 0.866, 0.906),
    ],
    "wheel_x": (1.40, -1.34), "wheel_y": 0.845, "wheel_z": 0.356,
    "wheel_r": 0.356, "arch_r": 0.412,
    "mirror_x": [0.70],
    "trim": [
        (-2.40, -2.16, -0.80, 0.80, 0.150, 0.310),    # 后扩散器
        (-2.44, -2.20, -0.60, -0.53, 0.110, 0.300),
        (-2.44, -2.20, -0.24, -0.17, 0.110, 0.300),
        (-2.44, -2.20, 0.17, 0.24, 0.110, 0.300),
        (-2.44, -2.20, 0.53, 0.60, 0.110, 0.300),
    ],
    "skirt": [(-1.10, 1.14, 0.090, 0.170, 0.012, 0.050, 14)],
    "vent": [],   # 侧面黑色饰片已去掉
    "lamp": [],
    "tail": [
        (-2.355, -2.24, -0.660, 0.660, 0.760, 0.822),
        (-2.35, -2.24, 0.430, 0.665, 0.640, 0.735),
        (-2.35, -2.24, -0.665, -0.430, 0.640, 0.735),
    ],
    "exhaust": [(-2.30, -2.46, 0.070, 0.30, 0.330), (-2.30, -2.46, 0.070, -0.30, 0.330)],
    "accent": [
        (-2.28, -2.04, -0.90, 0.90, 1.098, 1.146),     # 大尾翼叶片
        (-2.26, -2.06, 0.905, 0.945, 0.985, 1.180),    # 尾翼端板（改高亮色）
        (-2.26, -2.06, -0.945, -0.905, 0.985, 1.180),
        (-2.24, -2.12, 0.40, 0.48, 0.965, 1.090),      # 尾翼立柱
        (-2.24, -2.12, -0.48, -0.40, 0.965, 1.090),
    ],
}

# ---------------------------------------------------------------- 掀背小钢炮
# 短、高、方屁股、车顶小尾翼。青色那台的座驾。
SPECS["hatch"] = {
    "body": [
        (-2.02, 0.822, 0.250, 0.980),
        (-1.94, 0.864, 0.200, 1.008),
        (-1.70, 0.890, 0.180, 1.014),
        (-1.30, 0.900, 0.175, 1.008),
        (-0.85, 0.896, 0.170, 1.002),
        (-0.40, 0.888, 0.165, 0.996),
        (0.00, 0.882, 0.160, 0.986),
        (0.45, 0.886, 0.162, 0.966),
        (0.90, 0.890, 0.170, 0.936),
        (1.30, 0.876, 0.180, 0.900),
        (1.62, 0.842, 0.195, 0.858),
        (1.86, 0.782, 0.220, 0.804),
        (2.03, 0.692, 0.250, 0.734),
    ],
    "nexp": 5.2,
    "cab_flush": True,   # 座舱两侧与车体同宽（不是中置窄舱）
    "cab_flat": True,    # 侧窗是竖直平面（不是弧面）
    "cab_raise": 0.135,  # 座舱高度（中间抬高 135mm，两端不动）
    "roof_frac": (0.58, 0.28),
    "cab": [
        (-1.80, 0.612, 1.002, 1.292),
        (-1.66, 0.632, 1.004, 1.312),
        (-1.30, 0.642, 1.006, 1.328),
        (-0.80, 0.642, 1.004, 1.332),
        (-0.30, 0.632, 1.000, 1.322),
        (0.10, 0.612, 0.994, 1.292),
        (0.45, 0.562, 0.982, 1.180),
        (0.66, 0.482, 0.966, 1.022),
    ],
    "wheel_x": (1.30, -1.28), "wheel_y": 0.775, "wheel_z": 0.322,
    "wheel_r": 0.322, "arch_r": 0.376, "wheel_hw": 0.122, "rim_r": 0.212,
    "mirror_x": [0.60],
    "trim": [
        (-2.06, -1.92, -0.70, 0.70, 0.190, 0.300),    # 后杠下沿
        (1.36, 1.74, -0.40, 0.40, 0.866, 0.882),      # 机盖进气
    ],
    "skirt": [(-1.02, 1.06, 0.110, 0.200, 0.010, 0.040, 12)],
    "vent": [],   # 侧面黑色饰片已去掉
    "lamp": [],
    "tail": [
        (-2.045, -1.95, 0.400, 0.660, 0.760, 0.900),
        (-2.045, -1.95, -0.660, -0.400, 0.760, 0.900),
    ],
    "exhaust": [(-1.98, -2.10, 0.052, 0.42, 0.250)],
    "accent": [
        (-1.84, -1.72, -0.70, 0.70, 1.316, 1.344),     # 车顶小尾翼
        (-1.86, -1.74, 0.560, 0.700, 1.286, 1.312),    # 尾翼端板（改高亮色）
        (-1.86, -1.74, -0.700, -0.560, 1.286, 1.312),
    ],
}

# ---------------------------------------------------------------- 老式肌肉车
# 超长机舱、方窗、镀铬保险杠、机器盖进气口。黑色那台的座驾。
SPECS["muscle"] = {
    "body": [
        (-2.46, 0.815, 0.292, 0.880),   # 尾端（切口更方）
        (-2.44, 0.856, 0.262, 0.930),
        (-2.34, 0.905, 0.216, 0.968),   # 尾板
        (-2.20, 0.940, 0.180, 0.988),
        (-2.00, 0.955, 0.164, 0.997),   # 长后甲板
        (-1.78, 0.962, 0.158, 1.000),
        (-1.60, 0.966, 0.156, 1.002),   # 后轮拱（外鼓）
        (-1.40, 0.958, 0.155, 1.000),
        (-1.12, 0.952, 0.155, 0.998),
        (-0.80, 0.948, 0.155, 0.996),
        (-0.46, 0.945, 0.155, 0.994),
        (-0.10, 0.944, 0.155, 0.992),
        (0.26, 0.945, 0.155, 0.988),
        (0.62, 0.948, 0.155, 0.982),    # 风挡根部（超长机舱起点）
        (1.00, 0.952, 0.156, 0.976),
        (1.30, 0.958, 0.158, 0.972),    # 前轮拱（外鼓）
        (1.62, 0.950, 0.164, 0.964),
        (1.96, 0.928, 0.172, 0.948),
        (2.26, 0.872, 0.190, 0.910),
        (2.46, 0.760, 0.212, 0.855),    # 车头（方切口、机舱盖几乎水平）
    ],
    "nexp": 7.6,
    "cab_flush": True,   # 座舱两侧与车体同宽
    "cab_flat": True,    # 侧窗是竖直平面
    "cab_raise": 0.045,  # 车顶再抬 45mm（参考线稿的座舱比例更高）
    "roof_frac": (0.58, 0.28),
    "cab": [
        (-1.05, 0.560, 0.968, 1.040),   # 后窗根部（落到长甲板上）
        (-0.98, 0.620, 0.972, 1.150),   # C 柱快背斜坡
        (-0.82, 0.680, 0.976, 1.292),
        (-0.62, 0.715, 0.978, 1.374),
        (-0.38, 0.728, 0.980, 1.400),   # 车顶最高点
        (-0.08, 0.728, 0.980, 1.402),
        (0.20, 0.720, 0.978, 1.396),
        (0.40, 0.700, 0.974, 1.372),    # 风挡上沿
        (0.52, 0.650, 0.968, 1.220),    # 陡风挡
        (0.60, 0.590, 0.962, 1.080),
        (0.66, 0.500, 0.955, 0.985),    # 风挡根部（收到机舱盖）
    ],
    "wheel_x": (1.30, -1.60), "wheel_y": 0.830, "wheel_z": 0.366,
    "wheel_r": 0.366, "arch_r": 0.430, "rim_r": 0.246, "spokes": 6,
    "mirror_x": [0.76],
    "trim": [
        (1.02, 1.46, -0.30, 0.30, 0.950, 0.972),      # 机器盖进气口底座
        (-2.50, -2.36, -0.80, 0.80, 0.236, 0.332),    # 尾下包围
    ],
    "skirt": [(-1.20, 1.24, 0.118, 0.212, 0.010, 0.042, 12)],
    "vent": [],   # 侧面黑色饰片已去掉
    "lamp": [],
    "tail": [
        (-2.50, -2.38, 0.330, 0.780, 0.640, 0.762),
        (-2.50, -2.38, -0.780, -0.330, 0.640, 0.762),
    ],
    "metal_box": [(2.34, 2.56, -0.840, 0.840, 0.300, 0.472),
                  (-2.58, -2.38, -0.840, 0.840, 0.300, 0.472)],
    "colors": {"metal": (0.760, 0.780, 0.820, 1.0)},   # 镀铬保险杠
    "exhaust": [(-2.44, -2.60, 0.062, 0.44, 0.276), (-2.44, -2.60, 0.062, -0.44, 0.276)],
    "accent": [(1.04, 1.44, -0.22, 0.22, 0.968, 0.996),    # 机器盖进气口（赛道涂装色）
               (-1.94, -1.36, -0.62, 0.62, 0.994, 1.012)],  # 后箱鸭尾
}


# =====================================================================
# 前脸：每台车一套细节（灯腔 / 灯组 / 进气格栅 / 下包围 / 前铲）
# 块 = (x0,x1,y0,y1,z0,z1)；圆柱 = (x0,x1,y,z,r,segs)，y 自动左右镜像
# =====================================================================
def _F():
    return {"lamp": [], "lamp_cyl": [], "trim": [], "trim_cyl": [],
            "metal": [], "metal_cyl": [], "accent": [], "bumper": []}


def _sym(F, key, x0, x1, y0, y1, z0, z1):
    """左右镜像各放一块"""
    F[key].append((x0, x1, y0, y1, z0, z1))
    F[key].append((x0, x1, -y1, -y0, z0, z1))


def _sym_cyl(F, key, x0, x1, y, z, r, segs=14):
    F[key].append((x0, x1, y, z, r, segs))
    F[key].append((x0, x1, -y, z, r, segs))


def front_gt():
    """现代超跑：L 形 LED 灯带 + 梯形格栅（三条横栅）+ 深色下包围与一体前铲
    车头端面在 x=2.28，所以所有细节都必须跨过这个平面才看得见。"""
    F = _F()
    # 灯腔底板（深色，比灯组外扩一圈，形成灯框）
    _sym(F, "trim", 2.272, 2.294, 0.318, 0.666, 0.538, 0.612)
    # 主灯横条 + 内侧下折（L 形）
    _sym(F, "lamp", 2.290, 2.312, 0.334, 0.650, 0.552, 0.598)
    _sym(F, "lamp", 2.290, 2.306, 0.334, 0.392, 0.468, 0.552)
    # 灯眉（压在灯组上沿）
    _sym(F, "trim", 2.272, 2.316, 0.326, 0.670, 0.598, 0.616)
    # 中央格栅底板 + 三条横栅
    F["trim"].append((2.272, 2.296, -0.502, 0.502, 0.250, 0.416))
    for k in range(3):
        z = 0.272 + k * 0.050
        F["trim"].append((2.292, 2.308, -0.468, 0.468, z, z + 0.016))
    # 两侧导流口 + 两片竖鳍
    _sym(F, "trim", 2.272, 2.298, 0.548, 0.752, 0.248, 0.404)
    _sym(F, "trim", 2.294, 2.310, 0.626, 0.642, 0.256, 0.392)
    _sym(F, "trim", 2.294, 2.310, 0.688, 0.704, 0.256, 0.392)
    # 下包围：走 bumper 件（车身色，不再是一块黑塑料）
    F["bumper"].append((2.020, 2.292, -0.742, 0.742, 0.110, 0.262))
    # 车头徽标（涂装色）
    F["accent"].append((2.296, 2.320, -0.052, 0.052, 0.450, 0.502))
    return F


def front_wedge():
    """楔形超跑：极细割线大灯 + 大嘴竖鳍 + 前铲 + 侧小翼"""
    F = _F()
    # 灯腔
    _sym(F, "trim", 2.332, 2.354, 0.266, 0.584, 0.436, 0.520)
    # 灯带 + 内侧下切
    _sym(F, "lamp", 2.350, 2.372, 0.274, 0.572, 0.468, 0.500)
    _sym(F, "lamp", 2.350, 2.368, 0.274, 0.322, 0.398, 0.470)
    # 灯眉
    _sym(F, "trim", 2.332, 2.376, 0.262, 0.580, 0.500, 0.516)
    # 大嘴进气 + 三对竖鳍
    F["trim"].append((2.332, 2.356, -0.548, 0.548, 0.180, 0.390))
    for yy in (0.108, 0.228, 0.348):
        _sym(F, "trim", 2.354, 2.372, yy - 0.008, yy + 0.008, 0.190, 0.382)
    # 下唇：走 bumper 件（车身色）
    F["bumper"].append((2.160, 2.340, -0.660, 0.660, 0.116, 0.194))
    # 侧小翼
    _sym(F, "trim", 2.012, 2.158, 0.598, 0.738, 0.244, 0.286)
    # 中央刀片（涂装色）
    F["accent"].append((2.356, 2.376, -0.300, 0.300, 0.202, 0.230))
    return F


def front_hatch():
    """掀背钢炮：圆形大灯（灯杯 + 灯罩）+ 横条格栅 + 雾灯"""
    F = _F()
    # 圆形大灯：灯杯（深色，在端面之外）+ 玻璃
    _sym_cyl(F, "trim_cyl", 2.028, 2.050, 0.452, 0.614, 0.106)
    _sym_cyl(F, "lamp_cyl", 2.044, 2.068, 0.452, 0.614, 0.086)
    # 灯眉板
    _sym(F, "trim", 2.028, 2.060, 0.330, 0.582, 0.684, 0.724)
    # 中央格栅 + 两条横条 + 徽标
    F["trim"].append((2.028, 2.048, -0.338, 0.338, 0.464, 0.590))
    for k in (0.500, 0.542):
        F["metal"].append((2.044, 2.062, -0.318, 0.318, k, k + 0.018))
    F["accent"].append((2.046, 2.072, -0.058, 0.058, 0.500, 0.554))
    # 下进气 + 三条横栅 + 雾灯
    F["trim"].append((2.028, 2.048, -0.458, 0.458, 0.230, 0.376))
    for k in (0.256, 0.296, 0.336):
        F["trim"].append((2.044, 2.062, -0.432, 0.432, k, k + 0.016))
    _sym_cyl(F, "lamp_cyl", 2.044, 2.072, 0.286, 0.352, 0.040, 10)
    # 下包围：走 bumper 件（车身色）
    F["bumper"].append((1.900, 2.042, -0.652, 0.652, 0.112, 0.236))
    return F


def front_muscle():
    """老式肌肉车：四圆灯（镀铬灯杯）+ 镀铬竖条格栅 + 保险杠护杠"""
    F = _F()
    # 四个圆灯：镀铬灯杯在外、玻璃略凸
    for yy in (0.502, 0.652):
        _sym_cyl(F, "metal_cyl", 2.470, 2.494, yy, 0.640, 0.092)
        _sym_cyl(F, "lamp_cyl", 2.490, 2.516, yy, 0.640, 0.074)
    # 中央格栅（深色）+ 竖条 + 上下镀铬框条
    F["trim"].append((2.470, 2.486, -0.406, 0.406, 0.476, 0.782))
    for i in range(6):
        yy = -0.380 + i * 0.152
        F["metal"].append((2.484, 2.502, yy - 0.012, yy + 0.012, 0.494, 0.764))
    F["metal"].append((2.486, 2.506, -0.412, 0.412, 0.472, 0.490))
    F["metal"].append((2.486, 2.506, -0.412, 0.412, 0.768, 0.786))
    # 保险杠护杠
    _sym(F, "metal", 2.458, 2.540, 0.300, 0.356, 0.276, 0.626)
    # 下包围：走 bumper 件（车身色，压在镀铬保险杠下方）
    F["bumper"].append((2.220, 2.482, -0.800, 0.800, 0.146, 0.334))
    return F


FRONTS = {"gt": front_gt, "wedge": front_wedge, "hatch": front_hatch, "muscle": front_muscle}


def apply_front(name, spec):
    """把前脸细节并进各部件列表（metal 走 metal_box / metal_cyl）"""
    fn = FRONTS.get(name)
    if not fn:
        return
    F = fn()
    for src, dst in (("lamp", "lamp"), ("lamp_cyl", "lamp_cyl"),
                     ("trim", "trim"), ("trim_cyl", "trim_cyl"),
                     ("metal", "metal_box"), ("metal_cyl", "metal_cyl"),
                     ("accent", "accent"), ("bumper", "bumper")):
        spec.setdefault(dst, []).extend(F[src])


# =====================================================================
def main():
    meta = {}
    total = 0
    only = os.environ.get("CAR_ONLY")
    names = [n for n in ("gt", "wedge", "hatch", "muscle") if not only or n in only.split(",")]
    for name in names:
        spec = SPECS[name]
        apply_front(name, spec)
        n = build_one(name, spec)
        total += n
        meta[name] = {
            "wheelX": list(spec["wheel_x"]),
            "wheelY": [S["wheel_y_f"], S["wheel_y_r"]],
            "wheelZ": S["wheel_z"],
            "wheelR": spec["wheel_r"],
            "len": round(spec["body"][-1][0] - spec["body"][0][0], 3),
            "height": round(max(c[3] for c in spec["cab"]), 3),
            "polys": n,
        }
    with open(os.path.join(ASSETS, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print("META", json.dumps(meta, ensure_ascii=False))
    print("ALL DONE total polys", total)


main()
