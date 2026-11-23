#!/usr/bin/env python3
# Рисует фон окна установщика (DMG): заголовок «Artifact» и пунктирную стрелку
# от иконки приложения к папке «Программы». Пишет background.png (1x) и background@2x.png.
# Координаты иконок задаёт scripts/build-dmg.sh — здесь они должны совпадать.
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 660, 400          # размер окна в точках
ICON_Y = 215             # центр иконок по вертикали
APP_X, DEST_X = 170, 490 # центры иконок по горизонтали

TOP = (247, 247, 255)
BOTTOM = (226, 228, 250)
INK = (44, 40, 120)
ARROW = (120, 122, 170)
SPARK = (196, 198, 245)


def font(size, weight):
    f = ImageFont.truetype("/System/Library/Fonts/SFNS.ttf", size)
    try:
        f.set_variation_by_name(weight)
    except Exception:
        pass
    return f


def sparkle(d, cx, cy, r, fill):
    # Четырёхлучевая звёздочка, как на иконке.
    k = r * 0.22
    d.polygon([(cx, cy - r), (cx + k, cy - k), (cx + r, cy), (cx + k, cy + k),
               (cx, cy + r), (cx - k, cy + k), (cx - r, cy), (cx - k, cy - k)], fill=fill)


def render(s):
    img = Image.new("RGB", (W * s, H * s))
    px = img.load()
    for y in range(H * s):
        t = y / (H * s - 1)
        row = tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM))
        for x in range(W * s):
            px[x, y] = row

    # Мягкое сияние за заголовком.
    glow = Image.new("L", img.size, 0)
    ImageDraw.Draw(glow).ellipse([(W / 2 - 200) * s, -60 * s, (W / 2 + 200) * s, 140 * s], fill=60)
    glow = glow.filter(ImageFilter.GaussianBlur(50 * s))
    img = Image.composite(Image.new("RGB", img.size, (255, 255, 255)), img, glow)

    d = ImageDraw.Draw(img)
    title = font(54 * s, "Bold")
    d.text((W / 2 * s, 70 * s), "Artifact", font=title, fill=INK, anchor="mm")

    # Пунктир + стрелка между иконками.
    y = ICON_Y * s
    x0, x1 = (APP_X + 92) * s, (DEST_X - 92) * s
    dash, gap, th = 14 * s, 10 * s, 7 * s
    x = x0
    head = 26 * s
    while x + dash < x1 - head:
        d.rounded_rectangle([x, y - th / 2, x + dash, y + th / 2], radius=th / 2, fill=ARROW)
        x += dash + gap
    d.line([(x1 - head * 1.6, y), (x1, y)], fill=ARROW, width=th)
    d.line([(x1 - head, y - head), (x1, y), (x1 - head, y + head)], fill=ARROW, width=th, joint="curve")
    for cx, cy in [(x1, y), (x1 - head, y - head), (x1 - head, y + head)]:
        d.ellipse([cx - th / 2, cy - th / 2, cx + th / 2, cy + th / 2], fill=ARROW)

    for cx, cy, r in [(118, 64, 10), (548, 46, 7), (590, 110, 5), (70, 130, 5), (604, 340, 8), (52, 352, 6)]:
        sparkle(d, cx * s, cy * s, r * s, SPARK)

    hint = font(13 * s, "Regular")
    d.text((W / 2 * s, 352 * s), "Перетащите Artifact в папку «Программы»", font=hint, fill=ARROW, anchor="mm")
    return img


out = sys.argv[1]
render(1).save(f"{out}/background.png")
render(2).save(f"{out}/background@2x.png")
