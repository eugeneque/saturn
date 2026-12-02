#!/usr/bin/env python3
"""Собирает веб-шрифт «Apple Emoji»: эмодзи Apple на любой платформе (Windows, Linux, Android).

Источники (передать путями):
  AppleColorEmoji-Linux.ttf  https://github.com/samuelngs/apple-emoji-ttf/releases — Apple Color Emoji в CBDT
  emoji-test.txt             https://unicode.org/Public/emoji/16.0/emoji-test.txt

Последовательности (флаги, оттенки кожи, семьи, ZWJ) в исходном шрифте собираются таблицей AAT `morx`,
которую не умеет резать fontTools. Поэтому каждую последовательность из emoji-test прогоняем через HarfBuzz
(он понимает morx), берём получившийся рисунок и собираем новый шрифт с лигатурами GSUB `ccmp`
и одним растром 96 px. Дальше шрифт режется на куски по первому символу последовательности (~450 КБ);
подключает их saturnweb/assets/emoji/emoji.js — только те, эмодзи из которых реально есть на странице.
Статический CSS с unicode-range тут не годится: браузер качает каждый кусок, чей диапазон задевает текст,
а для последовательности все её символы (👍 и 🏽) должны быть в диапазоне одного куска — один 🏽 тянул бы всё.

Результат: saturnweb/assets/emoji/emoji-NN.woff2 и карта emoji-map.json.

Зависимости: pip install fonttools brotli uharfbuzz pillow
Запуск: python3 saturnweb/scripts/build-emoji-font.py AppleColorEmoji-Linux.ttf emoji-test.txt
"""
import hashlib
import io
import json
import sys
from pathlib import Path

import uharfbuzz as hb
from fontTools import subset
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.ttLib import TTFont, newTable
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib.tables import E_B_L_C_, _g_l_y_f
from PIL import Image

PPEM = 96            # единственный растр: чётко до 96 px на обычном экране и до 48 px на ретине
CHUNK_BYTES = 450_000  # ориентир размера куска; группа одного первого символа не делится
FAMILY = 'Apple Emoji'

src_font, src_test = Path(sys.argv[1]), Path(sys.argv[2])
out_dir = Path(__file__).resolve().parent.parent / 'assets/emoji'


def read_sequences():
    """Все последовательности emoji-test (полные, частичные и без VS16) в порядке файла."""
    seqs, seen = [], set()
    for line in src_test.read_text(encoding='utf-8').splitlines():
        if not line or line.startswith('#') or ';' not in line:
            continue
        cps = tuple(int(x, 16) for x in line.split(';')[0].split())
        if cps not in seen:
            seen.add(cps)
            seqs.append(cps)
    return seqs


font = TTFont(src_font)
hbfont = hb.Font(hb.Face(hb.Blob.from_file_path(str(src_font))))
cmap = font.getBestCmap()
strike_i = next(i for i, s in enumerate(font['CBLC'].strikes) if s.bitmapSizeTable.ppemX == PPEM)
bitmaps = font['CBDT'].strikeData[strike_i]


def shape(cps):
    buf = hb.Buffer()
    buf.add_codepoints(list(cps))
    buf.guess_segment_properties()
    hb.shape(hbfont, buf)
    return [hbfont.glyph_to_string(g.codepoint) for g in buf.glyph_infos]


# 1. Какой рисунок даёт каждая последовательность.
result = {}   # последовательность → кортеж исходных глифов-рисунков
skipped = []
for cps in read_sequences():
    if any(c not in cmap for c in cps):
        skipped.append(cps)
        continue
    drawn = tuple(g for g in shape(cps) if g in bitmaps)
    if not drawn or '.notdef' in drawn:
        skipped.append(cps)
        continue
    result[cps] = drawn

# 2. Новые глифы: одиночный рисунок берём как есть, несколько (пары с сердцем и т.п.) накладываем в один.
glyph_of = {}     # кортеж исходных глифов → имя глифа в новом шрифте
composites = {}   # имя нового глифа → PNG
for drawn in sorted(set(result.values())):
    if len(drawn) == 1:
        glyph_of[drawn] = drawn[0]
        continue
    canvas = Image.new('RGBA', (PPEM, PPEM))
    for g in drawn:
        b = bitmaps[g]
        m = b.metrics
        assert (m.width, m.height, m.BearingX) == (PPEM, PPEM, 0), g
        canvas.alpha_composite(Image.open(io.BytesIO(b.imageData)).convert('RGBA'))
    name = 'c' + hashlib.sha1('|'.join(drawn).encode()).hexdigest()[:10]
    png = io.BytesIO()
    canvas.save(png, 'PNG', optimize=True)
    composites[name] = png.getvalue()
    glyph_of[drawn] = name

# 3. Чистим шрифт: только нужный растр, без AAT и прочих таблиц Apple.
for tag in ('morx', 'feat', 'trak', 'bgcl', 'meta', 'DSIG', 'GPOS', 'GDEF', 'vhea', 'vmtx'):
    if tag in font:
        del font[tag]
cblc, cbdt = font['CBLC'], font['CBDT']
cblc.strikes = [cblc.strikes[strike_i]]
cbdt.strikeData = [bitmaps]

order = font.getGlyphOrder() + sorted(composites)
font.setGlyphOrder(order)
template_name = next(iter(bitmaps))
template = bitmaps[template_name]
for name, png in composites.items():
    g = type(template)(b'', font)
    g.metrics = type(template.metrics)()
    for k, v in vars(template.metrics).items():
        setattr(g.metrics, k, v)
    g.imageData = png
    bitmaps[name] = g
    font['hmtx'][name] = font['hmtx'][template_name]
ist = E_B_L_C_.eblc_index_sub_table_1(b'', font)
ist.indexFormat, ist.imageFormat = 1, 17
ist.names = sorted(composites)
cblc.strikes[0].indexSubTables.append(ist)

# Пустые контуры: без glyf/loca часть браузеров (OTS) шрифт не примет.
glyf = font['glyf'] = newTable('glyf')
glyf.glyphOrder = order
glyf.glyphs = {g: _g_l_y_f.Glyph() for g in order}
pen = TTGlyphPen(None)   # OTS отвергает glyf совсем без контуров — .notdef рисуем рамкой
for a, b in (((100, 0), (1948, 1600)), ((200, 100), (1848, 1500))):
    pen.moveTo(a); pen.lineTo((a[0], b[1])); pen.lineTo(b); pen.lineTo((b[0], a[1])); pen.closePath()
glyf.glyphs['.notdef'] = pen.glyph()
font['loca'] = newTable('loca')
font['head'].indexToLocFormat = 0
font['maxp'].tableVersion = 0x00010000
for k in ('maxPoints', 'maxContours', 'maxCompositePoints', 'maxCompositeContours', 'maxTwilightPoints',
          'maxStorage', 'maxFunctionDefs', 'maxInstructionDefs', 'maxStackElements',
          'maxSizeOfInstructions', 'maxComponentElements', 'maxComponentDepth'):
    setattr(font['maxp'], k, getattr(font['maxp'], k, 0) or 0)
font['maxp'].maxZones = 1

# 4. cmap и лигатуры.
new_cmap = {}
for cps, drawn in result.items():
    if len(cps) == 1:
        new_cmap[cps[0]] = glyph_of[drawn]
for cps in result:
    for c in cps:
        new_cmap.setdefault(c, cmap[c])   # ZWJ, VS16, теги, цифры кейкапов — служебные глифы исходника
for t in font['cmap'].tables:
    if t.isUnicode():
        t.cmap = {c: g for c, g in new_cmap.items() if t.format == 12 or c <= 0xFFFF}

rules = []
for cps, drawn in result.items():
    target = glyph_of[drawn]
    inp = [new_cmap[c] for c in cps]
    if inp != [target]:
        rules.append(f"  sub {' '.join(inp)} by {target};")
addOpenTypeFeaturesFromString(font, 'languagesystem DFLT dflt;\nfeature ccmp {\n' + '\n'.join(rules) + '\n} ccmp;\n')
for rec in font['name'].names:
    if rec.nameID in (1, 4, 16):
        rec.string = FAMILY
    elif rec.nameID == 6:
        rec.string = FAMILY.replace(' ', '')

# Шрифт целиком (промежуточный) — нужен, чтобы glyf/loca/CBLC пересчитались до нарезки.
full = io.BytesIO()
font.save(full)

# 5. Нарезка. Три класса последовательностей: без оттенка кожи, с одним оттенком (по классу на 🏻…🏿)
# и пары с разными оттенками (🧑🏻‍❤️‍🧑🏿, все в одном куске — редкие). Группа — первый символ (+ оттенок),
# куски набираются внутри класса.
# Браузер отдаёт кластер любому подключённому куску, чей unicode-range его покрывает. Внутри класса это
# решает замыкание: в кусок входит всё своего класса, что собирается из его символов. Между классами —
# порядок, который держит emoji.js: куски без оттенка выше кусков с оттенком, те выше пар; владелец
# присутствующей на странице последовательности всегда подключён и потому выигрывает.
TONES = range(0x1F3FB, 0x1F400)


def class_of(cps):
    t = sorted({c for c in cps if c in TONES})
    return 'base' if not t else ('pair' if len(t) > 1 else t[0])


def key_of(cps):
    c = class_of(cps)
    return ('pair',) if c == 'pair' else (cps[0], c)


groups = {}
for cps in result:
    groups.setdefault(key_of(cps), []).append(cps)
sizes = {g: len(b.imageData) for g, b in bitmaps.items()}
chunks = []
for cls in ['base', *TONES, 'pair']:
    cur, cur_bytes = [], 0
    for key, seqs in groups.items():
        if class_of(seqs[0]) != cls:
            continue
        weight = sum(sizes[glyph_of[result[s]]] for s in seqs)
        if cur and cur_bytes + weight > CHUNK_BYTES and cls != 'pair':
            chunks.append(cur)
            cur, cur_bytes = [], 0
        cur.append(key)
        cur_bytes += weight
    chunks.append(cur)

by_class = {}
for cps in result:
    by_class.setdefault(class_of(cps), []).append(cps)

out_dir.mkdir(parents=True, exist_ok=True)
for old in out_dir.glob('*.woff2'):
    old.unlink()
total, chunk_of = 0, {}
for n, keys in enumerate(chunks):
    cps = {c for k in keys for s in groups[k] for c in s}
    cls = class_of(groups[keys[0]][0])
    closure = [s for s in by_class[cls] if set(s) <= cps]
    opts = subset.Options()
    opts.layout_features = ['ccmp']
    opts.layout_closure = False   # замыкание считаем сами, только внутри класса
    opts.notdef_outline = True
    opts.name_IDs = ['*']
    opts.drop_tables = []
    part = TTFont(io.BytesIO(full.getvalue()))
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=cps, glyphs={glyph_of[result[s]] for s in closure})
    sub.subset(part)
    name = f'emoji-{n:02d}.woff2'
    part.flavor = 'woff2'
    part.save(out_dir / name)
    total += (out_dir / name).stat().st_size
    chunk_of.update({k: n for k in keys})

# Карта для saturnweb/assets/emoji/emoji.js: без оттенка — «первый символ → кусок» отрезками [от, до, кусок];
# с оттенком — {первый символ: [кусок для 🏻, 🏼, 🏽, 🏾, 🏿]}; пары — номер одного куска.
base = {k[0]: n for k, n in chunk_of.items() if k[-1] == 'base'}
runs = []
for c in sorted(base):
    if runs and runs[-1][1] == c - 1 and runs[-1][2] == base[c]:
        runs[-1][1] = c
    else:
        runs.append([c, c, base[c]])
tones = {}
for k, n in chunk_of.items():
    if len(k) == 2 and k[1] != 'base':
        tones.setdefault(str(k[0]), [-1] * 5)[k[1] - 0x1F3FB] = n
(out_dir / 'emoji-map.json').write_text(json.dumps(
    {'chunks': len(chunks), 'runs': runs, 'tones': tones, 'pairs': chunk_of[('pair',)]}, separators=(',', ':')) + '\n')
sizes_out = sorted((out_dir / f'emoji-{n:02d}.woff2').stat().st_size for n in range(len(chunks)))
print(f'{len(result)} последовательностей, пропущено {len(skipped)}, кусков {len(chunks)}, всего {total / 1e6:.1f} МБ, '
      f'самый большой {sizes_out[-1] / 1e6:.1f} МБ')
