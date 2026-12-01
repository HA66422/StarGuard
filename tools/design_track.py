"""赛道设计器 v2：多边形顶点 + 每个弯的圆角半径 → 自动闭合的「直道+圆弧」赛道。
   输出预览图与 JSON（控制多边形 + 半径），运行时由 track.js 用同一算法生成。
"""
import json, math, sys
from PIL import Image, ImageDraw

OUT = sys.argv[1] if len(sys.argv) > 1 else "."

# 多边形顶点（米），逆时针；每个顶点一个圆角半径（0 = 不做圆角）
POLY = [
    (-150, -150),   # A 最后一弯出弯 → 主直道
    (160, -150),    # B 主直道末端 / T1
    (235, -115),    # C
    (255, -40),     # D
    (225, 5),       # E 减速弯
    (245, 65),      # F
    (200, 125),     # G
    (110, 160),     # H
    (0, 168),       # I
    (-95, 125),     # J 发夹入口
    (-60, 60),      # K 发夹顶点
    (-130, 30),     # L
    (-190, -95),    # M
]
RADII = [40, 55, 60, 40, 30, 45, 55, 50, 40, 22, 18, 30, 45]

STEP = 0.6


def norm(v):
    l = math.hypot(v[0], v[1]) or 1.0
    return (v[0] / l, v[1] / l)


def build(poly, radii):
    n = len(poly)
    segs = []
    for i in range(n):
        p = poly[i]
        a = poly[(i - 1) % n]
        b = poly[(i + 1) % n]
        u = norm((p[0] - a[0], p[1] - a[1]))
        v = norm((b[0] - p[0], b[1] - p[1]))
        phi = math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])
        prev_len = math.dist(a, p)
        next_len = math.dist(p, b)
        R = radii[i]
        t = 0.0 if R <= 0 else R * math.tan(abs(phi) / 2)
        tmax = 0.46 * min(prev_len, next_len)
        if t > tmax:
            t = tmax
            R = t / max(1e-6, math.tan(abs(phi) / 2)) if abs(phi) > 1e-6 else 0
        segs.append(dict(i=i, p=p, u=u, v=v, phi=phi, R=R, t=t,
                         entry=(p[0] - u[0] * t, p[1] - u[1] * t),
                         exit=(p[0] + v[0] * t, p[1] + v[1] * t)))
    return segs


def path_points(segs):
    """按顺序输出：进入点→圆弧→直道…的点列。"""
    n = len(segs)
    pts = []
    heads = []
    for i in range(n):
        s = segs[i]
        # 从上一个 exit 到本 entry 的直道
        if i > 0:
            a = segs[i - 1]["exit"]
            b = s["entry"]
            L = math.dist(a, b)
            m = max(1, int(L / STEP))
            for k in range(m):
                pts.append((a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m))
                heads.append(math.atan2(b[1] - a[1], b[0] - a[0]))
        if s["R"] > 1e-6 and abs(s["phi"]) > 1e-6:
            p, u, v = s["p"], s["u"], s["v"]
            w = norm((v[0] - u[0], v[1] - u[1]))
            # 圆心到顶点距离：R / cos(phi/2)。（用 sin 会让圆弧圆心到切点距离 ≠ R，
            # 每个弯在 entry 处产生 ~40m 跳变，长度虚增到 3491m、minRadius 掉到 10.8m）
            dist = s["R"] / math.cos(abs(s["phi"]) / 2)
            C = (p[0] + w[0] * dist, p[1] + w[1] * dist)
            a0 = math.atan2(s["entry"][1] - C[1], s["entry"][0] - C[0])
            arc_len = abs(s["phi"]) * s["R"]
            m = max(3, int(arc_len / STEP))
            for k in range(m):
                ang = a0 + s["phi"] * k / m
                pts.append((C[0] + s["R"] * math.cos(ang), C[1] + s["R"] * math.sin(ang)))
                heads.append(heads[-1] if heads else 0)
                heads[-1] = math.atan2(math.cos(ang), -math.sin(ang)) if s["phi"] > 0 else math.atan2(-math.cos(ang), math.sin(ang))
    # 闭合：最后一段直道回到起点
    a = segs[-1]["exit"]
    b = segs[0]["entry"]
    L = math.dist(a, b)
    m = max(1, int(L / STEP))
    for k in range(m):
        pts.append((a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m))
        heads.append(math.atan2(b[1] - a[1], b[0] - a[0]))
    return pts


def radii_of(pts):
    out = []
    for i in range(len(pts)):
        a = pts[(i - 10) % len(pts)]
        b = pts[i]
        c = pts[(i + 10) % len(pts)]
        ab = math.dist(a, b); bc = math.dist(b, c); ca = math.dist(a, c)
        area = abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2
        out.append(1e9 if area < 1e-6 else ab * bc * ca / (4 * area))
    return out


segs = build(POLY, RADII)
pts = path_points(segs)
rr = radii_of(pts)
length = sum(math.dist(pts[i], pts[(i + 1) % len(pts)]) for i in range(len(pts)))

print("corners:")
for s in segs:
    print("  V%-2d angle=%7.1f deg  R=%6.1f  t=%6.1f  entry=(%7.1f,%7.1f)" % (
        s["i"], math.degrees(s["phi"]), s["R"], s["t"], s["entry"][0], s["entry"][1]))
print(json.dumps({"length": round(length, 1), "minRadius": round(min(rr), 1),
                  "points": len(pts), "totalTurn": round(sum(s["phi"] for s in segs) * 180 / math.pi, 1)}))

# ---- 预览 ----
W, pad, hw = 900, 50, 6.6
xs = [p[0] for p in pts]; zs = [p[1] for p in pts]
minx, maxx, minz, maxz = min(xs), max(xs), min(zs), max(zs)
sc = (W - 2 * pad) / max(maxx - minx, maxz - minz)
cx0, cz0 = (minx + maxx) / 2, (minz + maxz) / 2
def tf(p):
    return (pad + (p[0] - cx0) * sc + (W - 2 * pad) / 2, pad + (p[1] - cz0) * sc + (W - 2 * pad) / 2)

img = Image.new("RGB", (W, W), (18, 22, 30))
dr = ImageDraw.Draw(img)
left, right = [], []
n = len(pts)
for i, p in enumerate(pts):
    q = pts[(i + 1) % n]
    d = (q[0] - p[0], q[1] - p[1])
    o = norm((-d[1], d[0]))
    left.append(tf((p[0] + o[0] * hw, p[1] + o[1] * hw)))
    right.append(tf((p[0] - o[0] * hw, p[1] - o[1] * hw)))
dr.polygon(left + right[::-1], fill=(72, 76, 84), outline=(120, 126, 136))
for i in range(0, n, 3):
    r = rr[i]
    color = (255, 80, 60) if r < 22 else (255, 170, 60) if r < 40 else (120, 200, 255)
    x, y = tf(pts[i])
    dr.ellipse([x - 1, y - 1, x + 1, y + 1], fill=color)
dr.line([tf(pts[0]), tf(pts[3])], fill=(255, 60, 60), width=5)
for s in segs:
    x, y = tf(s["p"])
    dr.text((x + 4, y + 2), "V%d" % s["i"], fill=(200, 210, 230))
dr.text((12, 12), f"len={length:.0f}m minR={min(rr):.1f}m pts={n}", fill=(235, 235, 235))
dr.text((12, 30), "red<22m orange<40m blue=fast  (top view, +z down)", fill=(150, 160, 180))
img.save(OUT + "/tools/design_preview.png")

with open(OUT + "/tools/track_spec.json", "w", encoding="utf-8") as f:
    json.dump({"poly": [[round(a, 1), round(b, 1)] for a, b in POLY],
               "radii": RADII, "halfWidth": 6.6}, f, ensure_ascii=False, indent=1)
print("preview saved")
