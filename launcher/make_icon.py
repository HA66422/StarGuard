"""生成启动器图标 racing-game/launcher/icon.ico（多尺寸，纯 PIL 绘制，无外部素材）"""
from PIL import Image, ImageDraw

BG = (18, 22, 30, 255)
ORANGE = (255, 106, 43, 255)
DEEP = (198, 62, 26, 255)
WHITE = (240, 244, 250, 255)
GLASS = (32, 52, 74, 255)
TIRE = (24, 26, 31, 255)
RIM = (190, 198, 210, 255)


def draw(size):
    S = size * 4                      # 4x 超采样后缩小，边缘干净
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    r = int(S * 0.22)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, fill=BG)

    # 路面
    d.rectangle([0, int(S * 0.70), S, S], fill=(38, 42, 50, 255))
    # 中央虚线
    for i in range(3):
        y = int(S * 0.80) + i * int(S * 0.06)
        d.rectangle([int(S * 0.44), y, int(S * 0.56), y + int(S * 0.03)], fill=(226, 230, 236, 170))

    # 车身（俯视一点的斜后 3/4 视角，简化为梯形）
    body = [
        (S * 0.16, S * 0.60), (S * 0.30, S * 0.44), (S * 0.70, S * 0.44),
        (S * 0.84, S * 0.60), (S * 0.82, S * 0.70), (S * 0.18, S * 0.70),
    ]
    d.polygon(body, fill=ORANGE)
    # 车顶 / 玻璃
    d.polygon([(S * 0.31, S * 0.45), (S * 0.40, S * 0.30), (S * 0.60, S * 0.30), (S * 0.69, S * 0.45)], fill=GLASS)
    d.polygon([(S * 0.33, S * 0.44), (S * 0.41, S * 0.33), (S * 0.59, S * 0.33), (S * 0.67, S * 0.44)], fill=(52, 78, 104, 255))
    # 高光条
    d.rectangle([int(S * 0.18), int(S * 0.575), int(S * 0.82), int(S * 0.605)], fill=WHITE)
    d.rectangle([int(S * 0.40), int(S * 0.30), int(S * 0.60), int(S * 0.335)], fill=WHITE)

    # 轮胎
    for cx in (0.255, 0.745):
        d.ellipse([S * (cx - 0.105), S * 0.575, S * (cx + 0.105), S * 0.775], fill=TIRE)
        d.ellipse([S * (cx - 0.048), S * 0.634, S * (cx + 0.048), S * 0.726], fill=RIM)
    # 尾灯
    d.rectangle([int(S * 0.20), int(S * 0.655), int(S * 0.34), int(S * 0.688)], fill=(255, 70, 70, 255))
    d.rectangle([int(S * 0.66), int(S * 0.655), int(S * 0.80), int(S * 0.688)], fill=(255, 70, 70, 255))
    return im.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    import os
    here = os.path.dirname(os.path.abspath(__file__))
    sizes = [256, 128, 64, 48, 32, 16]
    imgs = [draw(s) for s in sizes]
    out = os.path.join(here, "icon.ico")
    imgs[0].save(out, format="ICO", sizes=[(s, s) for s in sizes])
    imgs[0].save(os.path.join(here, "icon_preview.png"))
    print("icon written:", out, os.path.getsize(out), "bytes")
