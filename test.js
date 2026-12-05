// 纯逻辑自测
const path = require('path');
const m = require(path.join(__dirname, 'main.js'));
const { splitSegments, findMasks } = m;

let pass = 0, fail = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + '\n       got  ' + g + '\n       want ' + w); }
}

const S = (t) => splitSegments(t, '@@', '@@');
const join = (segs) => segs.map((s) => (s.type === 'mask' ? '<' + s.value + '>' : s.value)).join('|');

console.log('默认 @@ 语法:');
eq('中间遮黑', join(S('党的领导是@@中国共产党领导@@。')), '党的领导是|<中国共产党领导>|。');
eq('句首', join(S('@@道路问题@@是第一位')), '<道路问题>|是第一位');
eq('句尾', join(S('本质是@@人民幸福@@')), '本质是|<人民幸福>');
eq('多段', join(S('@@A@@和@@B@@')), '<A>|和|<B>');
eq('连续三段', join(S('@@a@@b@@c@@')), '<a>|b|<c>');
eq('无标记', join(S('普通文本')), '普通文本');
eq('未闭合当文本', join(S('这里@@没闭合')), '这里@@没闭合');
eq('空遮黑当文本', join(S('x@@@@y')), 'x@@@@y');
eq('不跨行', join(S('@@第一行\n第二行@@')), '@@第一行\n第二行@@');
eq('表格单元格里的遮黑', S('| 论断 | @@答案@@ |').map((s) => s.type + ':' + s.value).join(','), 'text:| 论断 | ,mask:答案,text: |');

console.log('findMasks 区间:');
eq('单个区间', findMasks('ab@@xy@@cd', '@@', '@@').map((r) => [r.start, r.innerStart, r.innerEnd, r.end]), [[2, 4, 6, 8]]);
eq('两个区间', findMasks('@@a@@@@b@@', '@@', '@@').map((r) => r.value), ['a', 'b']);

console.log('自定义标记:');
eq('{{ }}', splitSegments('前{{中}}后', '{{', '}}').map((s) => s.type + ':' + s.value).join(','), 'text:前,mask:中,text:后');
eq('|| 仍可选（表格外）', splitSegments('a||b||c', '||', '||').map((s) => s.type).join(','), 'text,mask,text');

console.log('选中即遮（planWrap）:');
{
  const t = '甲 三次握手 乙 四次挥手 丙';
  const plan = m.planWrap(t, t.indexOf('三次握手'), t.indexOf('三次握手') + 4, '@@', '@@');
  eq('包住选区', t.slice(0, plan.start) + plan.insert + t.slice(plan.end), '甲 @@三次握手@@ 乙 四次挥手 丙');
  eq('没有旧遮黑时 cleared 为空', plan.cleared.length, 0);

  const t2 = '甲 @@三次握手@@ 乙';
  const a = t2.indexOf('次握');
  const plan2 = m.planWrap(t2, a, a + 2, '@@', '@@');
  eq('与旧遮黑重叠：拆旧的、包新的', t2.slice(0, plan2.start) + plan2.insert + t2.slice(plan2.end), '甲 三@@次握@@手 乙');
  eq('记下旧的内容', plan2.cleared, ['三次握手']);

  const t3 = 'x @@甲@@ y @@乙@@ z';
  const plan3 = m.planWrap(t3, 2, t3.length - 2, '@@', '@@');
  eq('跨两个遮黑：合成一个', t3.slice(0, plan3.start) + plan3.insert + t3.slice(plan3.end), 'x @@甲 y 乙@@ z');
  eq('两个旧的都记下', plan3.cleared, ['甲', '乙']);

  const t4 = '  答案  ';
  const plan4 = m.planWrap(t4, 0, t4.length, '@@', '@@');
  eq('选区两端空白被裁掉', plan4.insert, '@@答案@@');
  eq('全是空白时不动', m.planWrap('   ', 0, 3, '@@', '@@'), null);
}

console.log('取消遮黑（planUnwrap）:');
{
  const t = '甲 @@三次握手@@ 乙';
  const a = t.indexOf('次握');
  const plan = m.planUnwrap(t, a, a + 2, '@@', '@@');
  eq('选中段内文字 -> 拆掉标记', t.slice(0, plan.start) + plan.insert + t.slice(plan.end), '甲 三次握手 乙');
  eq('记下被拆的内容', plan.cleared, ['三次握手']);

  const t2 = '甲 @@一次@@ @@二次@@ 乙';
  const b = t2.indexOf('一次');
  const plan2 = m.planUnwrap(t2, b, t2.indexOf('二次') + 2, '@@', '@@');
  eq('跨两段一起拆', t2.slice(0, plan2.start) + plan2.insert + t2.slice(plan2.end), '甲 一次 二次 乙');

  const t3 = '@@三段@@';
  const plan3 = m.planUnwrap(t3, 3, 3, '@@', '@@');
  eq('光标在段内（无选区）也能拆', t3.slice(0, plan3.start) + plan3.insert + t3.slice(plan3.end), '三段');
  eq('没有遮黑时返回 null', m.planUnwrap('甲 乙', 0, 3, '@@', '@@'), null);
}

console.log('一键清除全文 @@（stripMasks）:');
{
  const t = '甲 @@一段@@ 乙 @@二段@@ 丙';
  const res = m.stripMasks(t, '@@', '@@');
  eq('数出两处', res.count, 2);
  eq('记下内容', res.values, ['一段', '二段']);
  let out = t;
  for (let i = res.changes.length - 1; i >= 0; i--) {
    const c = res.changes[i];
    out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  }
  eq('去掉所有标记', out, '甲 一段 乙 二段 丙');
  eq('没有遮黑时 count 为 0', m.stripMasks('甲 乙', '@@', '@@').count, 0);
}

console.log('界面语言判定:');
{
  const setLang = (v) => { global.window = { localStorage: { getItem: () => v } }; };
  setLang('zh-CN');
  eq('中文界面用中文', m.tr('中文', 'English'), '中文');
  setLang('zh');
  eq('zh 也用中文', m.tr('中文', 'English'), '中文');
  setLang('en');
  eq('英文界面用英文', m.tr('中文', 'English'), 'English');
  setLang(null);
  eq('没设置时默认英文', m.tr('中文', 'English'), 'English');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
