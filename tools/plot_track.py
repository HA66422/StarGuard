"""读取 tools/track_spec.json，画俯视图：路面、中心线、赛车线、曲率着色、起点。"""
import json, math, sys
from PIL import Image, ImageDraw

root = sys.argv[1] if len(sys.argv) > 1 else "."
spec = json.load(open(root + "/tools/track_spec.json", encoding="utf-8"))
P = spec["pts"]           # [x, y, z, k, bank, off]
HW = spec["half"]
N = len(P)
W, pad = 1000, 60

xs = [p[0] for p in P]; zs = [p[2] for p in P]
minx, maxx, minz, maxz = min(xs), max(xs), min(zs), max(zs)
sc = (W - 2 * pad) / max(maxx - minx, maxz - minz)
cx, cz = (minx + maxx) / 2, (minz + maxz) / 2


def tf(x, z):
    return (pad + (x - cx) * sc + (W - 2 * pad) / 2, pad + (z - cz) * sc + (W - 2 * pad) / 2)


img = Image.new("RGB", (W, W), (16, 20, 28))
dr = ImageDraw.Draw(img)

left, right = [], []
for i in range(N):
    px, py, pz, k = P[i][0], P[i][1], P[i][2], P[i][3]
    q = P[(i + 1) % N]
    dx, dz = q[0] - px, q[2] - pz
    l = math.hypot(dx, dz) or 1
    nx, nz = -dz / l, dx / l
    left.append(tf(px + nx * HW, pz + nz * HW))
    right.append(tf(px - nx * HW, pz - nz * HW))
dr.polygon(left + right[::-1], fill=(70, 74, 82), outline=(110, 116, 126))

# 曲率着色点
for i in range(0, N, 2):
    k = P[i][3]
    R = abs(1 / k) if abs(k) > 1e-6 else 1e9
    col = (255, 70, 60) if R < 30 else (255, 175, 60) if R < 60 else (110, 195, 255)
    x, y = tf(P[i][0], P[i][2])
    dr.ellipse([x - 1.6, y - 1.6, x + 1.6, y + 1.6], fill=col)

# 赛车线
rl = [tf(P[i][0] + (-P[i][2] + 0) * 0 + (-0 * 0), P[i][2]) for i in range(0)]
rl = []
for i in range(0, N):
    q = P[(i + 1) % N]
    dx, dz = q[0] - P[i][0], q[2] - P[i][2]
    l = math.hypot(dx, dz) or 1
    nx, nz = -dz / l, dx / l
    o = P[i][5]
    rl.append(tf(P[i][0] + nx * o, P[i][2] + nz * o))
dr.line(rl + [rl[0]], fill=(90, 240, 140), width=2)

# 起跑线
p0, p1 = P[0], P[1]
dx, dz = p1[0] - p0[0], p1[2] - p0[2]
l = math.hypot(dx, dz) or 1
nx, nz = -dz / l, dx / l
dr.line([tf(p0[0] + nx * HW, p0[2] + nz * HW), tf(p0[0] - nx * HW, p0[2] - nz * HW)],
        fill=(255, 255, 255), width=4)

# 标注 s 每 200m
for s in range(0, int(spec["len"]), 200):
    i = s if s < N else 0
    x, y = tf(P[i][0], P[i][2])
    dr.text((x + 5, y + 3), str(s), fill=(180, 190, 210))

dr.text((12, 12), "len=%.0fm  N=%d  half=%.1f" % (spec["len"], N, HW), fill=(235, 235, 235))
dr.text((12, 30), "red<30m R  orange<60m  blue=fast | green=racing line | white=start", fill=(150, 160, 180))
img.save(root + "/tools/track_plot.png")
print("track_plot.png saved")
