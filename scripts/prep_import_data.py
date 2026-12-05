# -*- coding: utf-8 -*-
"""prep_import_data.py — dist 数据 -> 导入用纯数组文件
data/dist/*.json 是 {_meta, <payload>} 包裹格式；转成 data/import/<coll>.json 纯数组。
kb_solar 有两个载荷（dates 主表入集合；index_grid 是衍生素引，不入库）。
"""
import json, os

SRC = r'C:\D\CAIE_tool\MyAIProduct2\diet-snap\data\dist'
DST = r'C:\D\CAIE_tool\MyAIProduct2\diet-snap\data\import'
os.makedirs(DST, exist_ok=True)

MAP = [
    # (源文件, 载荷键, 目标集合)
    ('dishes_draft.json', 'dishes', 'dishes'),
    ('foods.json', 'foods', 'foods'),
    ('portions.json', 'portions', 'portions'),
    ('kb_corpus.json', 'corpus', 'kb_corpus'),
]

# 数据侧 5 个中文气候区 -> 代码侧 zone id（today/index.js CITY_ZONE 只用 3 个）
# 映射仅影响索引壳查询字段；entry_ids 目前全为空占位，后补知识时再统一两套命名。
ZONE_MAP = {'东北': 'north-dry', '华北': 'north-dry', '江南': 'south-humid',
            '华南': 'south-humid', '西南': 'south-humid'}

for fname, key, coll in MAP:
    with open(os.path.join(SRC, fname), encoding='utf-8') as f:
        d = json.load(f)
    rows = d.get(key, [])
    out = os.path.join(DST, coll + '.json')
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(rows, f, ensure_ascii=False)
    print('%-12s %-16s rows=%d  ->  %s' % (fname, coll, len(rows), out))

# kb_solar 特殊：dates(按年节气表) 是 dict 不入库；index_grid 120 格入库，
# 字段 zone -> climate_zone（对齐 today/index.js 查询），原中文区保留为 zone_cn
with open(os.path.join(SRC, 'kb_solar.json'), encoding='utf-8') as f:
    solar = json.load(f)
grid = []
for g in solar.get('index_grid', []):
    grid.append({
        'term': g['term'],
        'climate_zone': ZONE_MAP.get(g['zone'], 'south-humid'),
        'zone_cn': g['zone'],
        'entry_ids': g.get('entry_ids', []),
    })
out = os.path.join(DST, 'kb_solar.json')
with open(out, 'w', encoding='utf-8') as f:
    json.dump(grid, f, ensure_ascii=False)
print('%-12s %-16s rows=%d  ->  %s' % ('kb_solar.json', 'kb_solar(index_grid)', len(grid), out))

# 补一个空集合内容说明（kb_safety 源数据为空，集合仍要建）
print('kb_safety: 源数据为空，仅建集合不导数据')
