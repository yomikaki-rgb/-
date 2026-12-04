"""Run: python validate_data.py (Python standard library only)."""
import json,re
from pathlib import Path

root=Path(__file__).resolve().parent
catalog=json.loads((root/'data/catalog.json').read_text(encoding='utf-8'))['kanji']
materials=json.loads((root/'data/materials.json').read_text(encoding='utf-8'))['materials']
errors=[]
def check(condition,message):
    if not condition: errors.append(message)

check(len({c['kanji'] for c in catalog})==len(catalog),'Catalog: duplicate kanji')
by_kanji={c['kanji']:c for c in catalog}
ids=set()
for m in materials:
    name=m.get('id','(missing id)')
    check(bool(m.get('id')) and name not in ids,f'{name}: missing or duplicate ID')
    ids.add(name)
    check(m.get('kanji') in by_kanji,f'{name}: target missing from catalog')
    check(m.get('grade')==by_kanji.get(m.get('kanji'),{}).get('grade'),f'{name}: grade differs from catalog')
    ts=m.get('tokens',[])
    check(bool(ts) and ''.join(t.get('text','') for t in ts)==m.get('text'),f'{name}: tokens do not match text')
    for t in ts:
        text=t.get('text','')
        check(bool(text),f'{name}: empty token')
        check(not re.search(r'[一-鿿々]',text) or bool(t.get('ruby')),f'{name}: kanji without ruby: {text}')
        check(m.get('kanji','') not in text or text==m.get('kanji'),f'{name}: target must have a separate token: {text}')
    image=m.get('image')
    if image:
        check(bool(re.fullmatch(r'images/[\w./-]+',image)),f'{name}: image path format')
        check((root/image).resolve().is_relative_to((root/'images').resolve()),f'{name}: image outside images folder')
        check((root/image).is_file(),f'{name}: missing image')
    if 'imageCrop' in m:
        c=m['imageCrop']
        check(0<=c['x']<1 and 0<=c['y']<1 and 0<c['width']<=1 and 0<c['height']<=1 and c['x']+c['width']<=1 and c['y']+c['height']<=1,f'{name}: invalid crop')
if errors:
    print('\n'.join(errors))
    raise SystemExit(1)
print(f'OK: {len(catalog)} kanji, {len(materials)} materials. IDs, grades, ruby, text, and image paths checked.')
