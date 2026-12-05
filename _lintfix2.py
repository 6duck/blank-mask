import re

p = r'D:\hermes\cache\scratch\blank-mask-180\main.js'
lines = open(p, encoding='utf-8').read().split('\n')

# 把顶层 `function name(` 改成 `const name = function name(`，同时把对应的收尾 `}` 变成 `};`
targets = [i for i, l in enumerate(lines) if re.match(r'^function \w+\(', l)]
converted = []
for idx in sorted(targets, reverse=True):
    line = lines[idx]
    name = re.match(r'^function (\w+)\(', line).group(1)
    # 找到从这一行开始的配对右括号（按花括号深度扫描）
    depth = 0
    end = None
    for j in range(idx, len(lines)):
        seg = lines[j]
        # 去掉字符串里的花括号影响（这些函数体里没有跨行的正则/模板）
        depth += seg.count('{') - seg.count('}')
        if depth == 0 and j > idx:
            end = j
            break
        if depth == 0 and j == idx and '{' not in seg:
            end = j
            break
    if end is None:
        raise SystemExit('找不到收尾: ' + name)
    if lines[end].strip() != '}':
        raise SystemExit('收尾不是单独的 } : %s 第 %d 行 = %r' % (name, end + 1, lines[end]))
    lines[end] = '};'
    lines[idx] = line.replace('function ' + name + '(', 'const ' + name + ' = function ' + name + '(', 1)
    converted.append(name)

open(p, 'w', encoding='utf-8').write('\n'.join(lines))
print('转换', len(converted), '个:', ', '.join(reversed(converted)))
