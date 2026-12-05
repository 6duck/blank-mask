import re, json, subprocess, sys

p = r'D:\hermes\cache\scratch\blank-mask-180\main.js'
s = open(p, encoding='utf-8').read()

# ---------- 1) 全角空格（lint 里唯一的 error） ----------
before = s.count('\u3000')
s = s.replace('\u3000', ' ')
print('去掉全角空格:', before, '->', s.count('\u3000'))

# ---------- 2) document -> activeDocument（弹出窗口兼容） ----------
cnt = 0
def swap(m):
    global cnt
    cnt += 1
    return 'activeDocument.'
s = re.sub(r'(?<![\w.$])document\.', swap, s)
print('document. -> activeDocument.:', cnt)

# ---------- 3) catch (e) -> catch（未使用的 e） ----------
out = subprocess.run(['npx', 'eslint', 'main.js', '-f', 'json'], capture_output=True, text=True,
                     encoding='utf-8', shell=True)
try:
    data = json.loads(out.stdout)
except Exception:
    print('lint 输出解析失败'); sys.exit(1)
lines = set()
for f in data:
    for m in f['messages']:
        if m.get('ruleId') == '@typescript-eslint/no-unused-vars' and "caught errors" in m['message']:
            lines.add(m['line'])
print('要改的 catch 行:', len(lines))

src = s.split('\n')
for ln in sorted(lines, reverse=True):
    i = ln - 1
    new = re.sub(r'catch \((\w+)\)', 'catch', src[i])
    if new == src[i]:
        # catch 可能和上一行连在一起
        new = re.sub(r'catch \((\w+)\)', 'catch', src[i])
    src[i] = new
s = '\n'.join(src)

open(p, 'w', encoding='utf-8').write(s)
print('ok')
