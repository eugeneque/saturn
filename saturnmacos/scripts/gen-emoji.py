#!/usr/bin/env python3
"""Собирает Resources/editor/emoji-data.js для выбора значка страницы.

Источники (положить в одну папку и передать её первым аргументом):
  emoji-test.txt              https://unicode.org/Public/emoji/latest/emoji-test.txt
  ann-ru.xml, ann-en.xml      cldr/common/annotations/{ru,en}.xml
  der-ru.xml, der-en.xml      cldr/common/annotationsDerived/{ru,en}.xml
"""
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

MAX_VERSION = 16.0  # выше — macOS может рисовать пустые квадраты
TONES = ['light', 'medium-light', 'medium', 'medium-dark', 'dark']
TONE_CHARS = {chr(0x1F3FB + i) for i in range(5)}
GROUPS = {
    'Smileys & Emotion': 'Смайлы и эмоции',
    'People & Body': 'Люди',
    'Animals & Nature': 'Животные и природа',
    'Food & Drink': 'Еда и напитки',
    'Travel & Places': 'Путешествия и места',
    'Activities': 'Занятия',
    'Objects': 'Предметы',
    'Symbols': 'Символы',
    'Flags': 'Флаги',
}

src = Path(sys.argv[1])
out = Path(__file__).resolve().parent.parent / 'Resources/editor/emoji-data.js'


def annotations(lang):
    names, words = {}, {}
    for kind in ('ann', 'der'):
        for a in ET.parse(src / f'{kind}-{lang}.xml').getroot().iter('annotation'):
            cp = a.get('cp')
            if a.get('type') == 'tts':
                names[cp] = a.text
            else:
                words[cp] = a.text.replace(' | ', ' ')
    return names, words


ru_names, ru_words = annotations('ru')
en_names, en_words = annotations('en')

groups, items, by_name = [], [], {}
group = None
line_re = re.compile(r'^([0-9A-F ]+?)\s*; fully-qualified\s*# (\S+) E(\d+\.\d+) (.+)$')
for line in (src / 'emoji-test.txt').read_text(encoding='utf-8').splitlines():
    if line.startswith('# group: '):
        name = line[9:].strip()
        group = len(groups) if name in GROUPS else None
        if group is not None:
            groups.append(GROUPS[name])
        continue
    m = line_re.match(line)
    if not m or group is None or float(m.group(3)) > MAX_VERSION:
        continue
    char, en = m.group(2), m.group(4)
    # «… : medium skin tone» с одним оттенком — вариант базовой эмодзи, а не отдельная.
    tone = re.fullmatch(r'(.+): (light|medium-light|medium|medium-dark|dark) skin tone', en)
    if tone and tone.group(1) in by_name:
        base = by_name[tone.group(1)]
        base.setdefault('tones', [None] * 5)[TONES.index(tone.group(2))] = char
        continue
    if any(c in TONE_CHARS for c in char):
        continue  # смешанные оттенки
    key = char.replace('️', '')
    it = {
        'c': char, 'g': len(groups) - 1,
        'n': ru_names.get(key) or ru_names.get(char) or en,
        'k': ' '.join(filter(None, [ru_words.get(key) or ru_words.get(char), en_names.get(key) or en, en_words.get(key) or en_words.get(char)])).lower(),
    }
    by_name[en] = it
    items.append(it)

rows = []
for it in items:
    row = [it['c'], it['g'], it['n'], it['k']]
    tones = it.get('tones')
    if tones and all(tones):
        row.append(tones)
    rows.append(row)

out.write_text(
    '// Сгенерировано scripts/gen-emoji.py из Unicode emoji-test.txt и CLDR — не править руками.\n'
    '// [символ, группа, название, слова для поиска, оттенки кожи?]\n'
    f'window.SaturnEmoji = {{ groups: {json.dumps(groups, ensure_ascii=False)}, list: {json.dumps(rows, ensure_ascii=False, separators=(",", ":"))} }};\n',
    encoding='utf-8')
print(f'{len(rows)} эмодзи, {sum(len(r) > 4 for r in rows)} с оттенками → {out}')
