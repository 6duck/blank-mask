// v1.5.0：快捷键 / 当前段边框 / 标记级数
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
global.activeDocument = global.document;   // 插件里用 activeDocument（弹出窗口兼容）
global.NodeFilter = dom.window.NodeFilter;

const P = require('./main.js');
const { comboFromEvent, normalizeLevels, normalizeHotkeys, hotkeysFor, DEFAULT_SETTINGS } = P;

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + '\n       got  ' + JSON.stringify(got) + '\n       want ' + JSON.stringify(want)); }
}

function makePlugin(over) {
  const p = Object.create(P.prototype);
  p.settings = Object.assign({}, DEFAULT_SETTINGS, {
    levels: normalizeLevels(null),
    hotkeys: normalizeHotkeys(null),
    tags: {},
  }, over || {});
  p.settings.tags = p.settings.tags || {};
  p.settings.fixed = {};
  p.saveData = async () => {};
  p._editorActiveIndex = null;
  p._lastReadingIndex = null;
  p.app = { workspace: { getActiveFile: () => ({ path: 'notes/test.md' }) } };
  p.mdView = () => ({ getMode: () => 'preview' }); // 假装在阅读模式
  return p;
}

console.log('组合键解析:');
eq('Alt+J', comboFromEvent({ altKey: true, code: 'KeyJ', key: 'j' }), 'Alt+J');
eq('Alt+Shift+3', comboFromEvent({ altKey: true, shiftKey: true, code: 'Digit3', key: '#' }), 'Alt+Shift+3');
eq('Alt+Enter', comboFromEvent({ altKey: true, code: 'Enter', key: 'Enter' }), 'Alt+Enter');
eq('Ctrl+Space', comboFromEvent({ ctrlKey: true, code: 'Space', key: ' ' }), 'Ctrl+Space');
eq('只按修饰键返回空', comboFromEvent({ altKey: true, code: 'AltLeft', key: 'Alt' }), '');

console.log('配置规范化:');
eq('标记级数默认 3', normalizeLevels(null).length, 3);
eq('标记级数上限 6', normalizeLevels([1, 2, 3, 4, 5, 6, 7, 8].map(() => ({ color: '#000000' }))).length, 6);
eq('非法颜色回退默认', normalizeLevels([{ color: 'red' }])[0].color, '#c9544f');
eq('缺失的快捷键补默认', normalizeHotkeys({ next: 'Alt+N' }).next.join('|'), 'Alt+N|');
eq('缺失的快捷键补默认(prev)', normalizeHotkeys({ next: 'Alt+N' }).prev.join('|'), 'Alt+ArrowUp|Alt+ArrowLeft');
eq('老的字符串快捷键升级成数组', normalizeHotkeys({ next: 'Alt+J' }).next.join('|'), 'Alt+J|');
eq('默认下一个绑两个键', normalizeHotkeys(null).next.join('|'), 'Alt+ArrowDown|Alt+ArrowRight');
eq('默认上一个绑两个键', normalizeHotkeys(null).prev.join('|'), 'Alt+ArrowUp|Alt+ArrowLeft');
eq('方向键组合可解析', comboFromEvent({ altKey: true, code: 'ArrowDown', key: 'ArrowDown' }), 'Alt+ArrowDown');
eq('hotkeysFor 展开数组', hotkeysFor({ next: ['A', 'B'] }, 'next').join(','), 'A,B');
eq('旧默认键被识别出来', P.isLegacyDefaults({ next:'Alt+J', prev:'Alt+K', toggle:'Alt+Enter', clear:'Alt+0', tag1:'Alt+1', tag2:'Alt+2', tag3:'Alt+3', tag4:'Alt+4', tag5:'Alt+5', tag6:'Alt+6' }), true);
eq('改过的键不算旧默认', P.isLegacyDefaults({ next: 'Alt+N' }), false);
eq('1.10 的 Ctrl 方向键也算旧默认（会升级到 Alt）', P.isLegacyDefaults({ next:['Ctrl+ArrowDown','Ctrl+ArrowRight'], prev:['Ctrl+ArrowUp','Ctrl+ArrowLeft'], toggle:['Alt+Enter',''], clear:['Alt+0',''], tag1:['Alt+1',''], tag2:['Alt+2',''], tag3:['Alt+3',''], tag4:['Alt+4',''], tag5:['Alt+5',''], tag6:['Alt+6',''], blur:['Escape',''] }), true);

console.log('body 颜色变量:');
const p1 = makePlugin({ levels: normalizeLevels([{ color: '#111111' }, { color: '#222222' }, { color: '#333333' }, { color: '#444444' }]) });
p1.applyBodyState();
eq('第1级颜色变量', document.body.style.getPropertyValue('--bm-tag-1-color'), '#111111');
eq('第4级颜色变量', document.body.style.getPropertyValue('--bm-tag-4-color'), '#444444');
eq('第5级没有变量', document.body.style.getPropertyValue('--bm-tag-5-color'), '');

console.log('当前段边框 + 键盘跳段:');
const root = document.createElement('div');
root.className = 'markdown-reading-view';
document.body.appendChild(root);
root.innerHTML = '<p>甲 @@三次握手@@ 乙 @@四次挥手@@ 丙 @@滑动窗口@@</p>';
const p2 = makePlugin();
p2.processElement(root, 'notes/test.md');
const spans = root.querySelectorAll('.blank-mask');
eq('渲染 3 段', spans.length, 3);

const pressNext = () => p2.onKeyDown({ altKey: true, code: 'ArrowDown', key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
pressNext();
eq('Alt+↓ 落到第一段', document.activeElement === spans[0], true);
eq('当前段带 is-active', spans[0].classList.contains('is-active'), true);
eq('只有一段带 is-active', root.querySelectorAll('.is-active').length, 1);
eq('当前段同时显形', spans[0].classList.contains('is-revealed') === false, true); // 阅读模式靠 focus 显形，不自动固定

p2.onKeyDown({ altKey: true, code: 'ArrowRight', key: 'ArrowRight', preventDefault() {}, stopPropagation() {} });
eq('Alt+→ 同义，到第二段', document.activeElement === spans[1], true);
eq('边框跟着移动', root.querySelectorAll('.is-active').length, 1);
eq('第一段不再带 active', spans[0].classList.contains('is-active'), false);

console.log('自定义快捷键生效:');
p2.settings.hotkeys.next = ['Alt+N', ''];
pressNext();
eq('旧的 Alt+↓ 不再触发', document.activeElement === spans[1], true);
p2.onKeyDown({ altKey: true, code: 'KeyN', key: 'n', preventDefault() {}, stopPropagation() {} });
eq('新的 Alt+N 触发跳段', document.activeElement === spans[2], true);

console.log('无当前段时从窗口内第一段开始:');
{
  // 让第 3 段落在窗口内，前两段在视口上方之外
  spans[0].getBoundingClientRect = () => ({ top: -400, bottom: -380 });
  spans[1].getBoundingClientRect = () => ({ top: -200, bottom: -180 });
  spans[2].getBoundingClientRect = () => ({ top: 120, bottom: 140 });
  p2.settings.hotkeys.next = ['Alt+ArrowDown', 'Alt+ArrowRight'];   // 上一段测试把键改过
  p2._lastReadingIndex = null;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();  // 清掉"当前段"
  spans.forEach((s) => s.classList.remove('is-active'));
  pressNext();
  eq('落到窗口内的那一段（不是全文第一段）', document.activeElement === spans[2], true);
  eq('窗口内的段带上 is-active', spans[2].classList.contains('is-active'), true);
  spans.forEach((s) => { delete s.getBoundingClientRect; });   // 还原桩，别影响后面的测试
}

console.log('滚动策略（目标在下 1/3 才滚，滚到上 1/3）:');
{
  const h = window.innerHeight || 768;
  const fake = { getBoundingClientRect: () => ({ top: 0 }), scrollTop: 0, clientHeight: h, scrollTo(o) { this.last = o; } };
  p2.scrollParent = () => fake;

  spans[1].getBoundingClientRect = () => ({ top: h * 0.1, bottom: h * 0.15 });
  p2.placeReadingEl(spans[1]);
  eq('目标在视口上半部：不滚动', fake.last, undefined);

  spans[1].getBoundingClientRect = () => ({ top: h * 0.9, bottom: h * 0.95 });
  p2.placeReadingEl(spans[1]);
  eq('目标在下 1/3：触发滚动', !!fake.last, true);
  eq('滚到视口上 1/3', Math.round(fake.last.top), Math.round(h * 0.9 - h / 3));

  fake.last = undefined;
  spans[1].getBoundingClientRect = () => ({ top: -200, bottom: -180 });
  p2.placeReadingEl(spans[1]);
  eq('目标在视口上方：也滚到上 1/3', Math.round(fake.last.top), Math.max(0, Math.round(-200 - h / 3)));
}

console.log('Alt+Enter 不会被 span 自己再切一次:');
{
  const sp = spans[0];
  p2.markActiveReading(sp);
  const before = sp.classList.contains('is-revealed');
  sp.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }));
  eq('带 Alt 的 Enter 交给全局处理，span 不自己切', sp.classList.contains('is-revealed'), before);
  sp.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  eq('不带修饰键的 Enter 仍然开合', sp.classList.contains('is-revealed'), !before);
  sp.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

console.log('失焦后仍能开合（靠 is-active 兜底）:');
{
  p2.jumpMask(1);
  const cur = document.querySelector('.markdown-reading-view .blank-mask.is-active');
  document.body.setAttribute('tabindex', '-1');
  document.body.focus();
  eq('焦点已经不在任何遮黑段上', document.activeElement === document.body, true);
  const before = cur.classList.contains('is-revealed');
  p2.toggleCurrent();
  eq('失焦状态下 Alt+Enter 仍然生效', cur.classList.contains('is-revealed'), !before);
  p2.toggleCurrent();
}

console.log('遮盖样式:');
{
  eq('合法样式保留', P.normalizeStyle('dotted'), 'dotted');
  eq('空值回退纯色块', P.normalizeStyle(''), 'solid');
  eq('非法值回退纯色块', P.normalizeStyle('gradient-x'), 'solid');
  eq('六种样式齐全', P.STYLES.map((s) => s.id).join(','), 'solid,soft,dotted,skeleton,glow,outline');

  p2.settings.maskStyle = 'glow';
  p2.applyBodyState();
  eq('切到模糊后 body 挂上对应类', document.body.classList.contains('blank-mask-style-glow'), true);
  p2.settings.maskStyle = 'outline';
  p2.applyBodyState();
  eq('换样式时旧类被摘掉', document.body.classList.contains('blank-mask-style-glow'), false);
  eq('新样式类挂上', document.body.classList.contains('blank-mask-style-outline'), true);
  eq('同时只存在一个样式类',
     ['solid','soft','dotted','skeleton','glow','outline'].filter((id) => document.body.classList.contains('blank-mask-style-' + id)).length, 1);
}


console.log('退出键盘流:');
{
  const box = document.createElement('div');
  box.className = 'markdown-reading-view';
  document.body.appendChild(box);
  box.innerHTML = '<p>甲 @@三次握手@@ 乙 @@四次挥手@@</p>';
  const p3 = makePlugin();
  p3.processElement(box, 'notes/exit.md');
  const ss = box.querySelectorAll ? box.querySelectorAll('.blank-mask') : [];
  p3.settings.hotkeys = normalizeHotkeys(null);
  p3.onKeyDown({ altKey: true, code: 'ArrowDown', key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
  eq('先跳到一段上', !!document.querySelector('.is-active'), true);

  const escEvent = (flag) => ({ key: 'Escape', code: 'Escape', preventDefault() { flag.blocked = true; }, stopPropagation() {} });
  let f = {};
  p3.onKeyDown(escEvent(f));
  eq('Esc 清掉当前段边框', document.querySelectorAll('.is-active').length, 0);
  eq('Esc 被拦下（不落到 Obsidian）', f.blocked, true);

  // 再按一次：没有当前段，也没有钉住的 -> 不该拦 Esc
  f = {};
  p3.onKeyDown(escEvent(f));
  eq('没东西可清时 Esc 放行', !!f.blocked, false);

  // 钉住一段后再按 Esc，第二次把钉住的收起来
  const first = box.querySelector('.blank-mask');
  first.classList.add('is-revealed');
  p3.onKeyDown(escEvent({}));
  eq('第一下没有当前段但有钉住 -> 直接收起', first.classList.contains('is-revealed'), false);
}


console.log('按住方向键连跳（节流）:');
{
  const box4 = document.createElement('div');
  box4.className = 'markdown-reading-view';
  document.body.insertBefore(box4, document.body.firstChild);   // 放最前面，让"全文第一段"就是它的

  box4.innerHTML = '<p>@@甲@@ @@乙@@ @@丙@@ @@丁@@</p>';
  const p4 = makePlugin();
  p4.settings.hotkeys = normalizeHotkeys(null);
  p4.processElement(box4, 'notes/hold.md');
  const sp = box4.querySelectorAll('.blank-mask');
  const hold = () => p4.onKeyDown({ altKey: true, code: 'ArrowDown', key: 'ArrowDown', repeat: true, preventDefault() {}, stopPropagation() {} });
  const idx = () => Array.prototype.findIndex.call(sp, (e) => e.classList.contains('is-active'));

  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();  // 清掉上一组测试留下的焦点
  document.querySelectorAll('.is-active').forEach((n) => n.classList.remove('is-active'));
  p4._lastReadingIndex = null;
  p4._lastNavAt = 0;
  hold();
  eq('按住时第一次重复能跳', idx(), 0);
  hold();
  eq('紧接着的重复被节流掉', idx(), 0);
  p4._lastNavAt = Date.now() - 500;
  hold();
  eq('隔够时间再重复，继续往下跳', idx(), 1);
  p4._lastNavAt = Date.now() - 500;
  hold();
  hold();
  hold();
  eq('三次按键里只有一次真正跳（其余被节流）', idx(), 2);

  const before = document.querySelectorAll('.is-revealed').length;
  p4.onKeyDown({ altKey: true, code: 'Enter', key: 'Enter', repeat: true, preventDefault() {}, stopPropagation() {} });
  eq('开合的重复按被忽略', document.querySelectorAll('.is-revealed').length, before);
  box4.remove();   // 别影响后面的测试
}

(async () => {
  console.log('钉住状态持久化:');
  {
    const bx = document.createElement('div');
    bx.className = 'markdown-reading-view';
    document.body.insertBefore(bx, document.body.firstChild);
    bx.innerHTML = '<p>甲 @@会记住@@ 乙 @@另一段@@</p>';
    const p6 = makePlugin();
    p6.processElement(bx, 'notes/keep.md');
    const ss = bx.querySelectorAll('.blank-mask');
    const ev = (t) => new window.MouseEvent(t, { bubbles: true });

    ss[0].dispatchEvent(ev('mousedown'));
    ss[0].dispatchEvent(ev('click'));
    eq('点一下＝钉住', ss[0].classList.contains('is-revealed'), true);
    eq('钉住写进了 settings.fixed', Object.keys(p6.settings.fixed).length, 1);
    eq('键里带笔记路径', Object.keys(p6.settings.fixed)[0].indexOf('notes/keep.md#') === 0, true);

    // 重新渲染（模拟重开笔记）后仍然是揭开的
    const bx2 = document.createElement('div');
    bx2.className = 'markdown-reading-view';
    document.body.insertBefore(bx2, document.body.firstChild);
    bx2.innerHTML = '<p>甲 @@会记住@@ 乙 @@另一段@@</p>';
    p6.processElement(bx2, 'notes/keep.md');
    const ss2 = bx2.querySelectorAll('.blank-mask');
    eq('重开后那段还是揭开的', ss2[0].classList.contains('is-revealed'), true);
    eq('没钉的那段仍是遮住的', ss2[1].classList.contains('is-revealed'), false);

    // 再点一次收回 -> 记录删掉
    ss2[0].dispatchEvent(ev('mousedown'));
    ss2[0].dispatchEvent(ev('click'));
    eq('收回后记录被删', Object.keys(p6.settings.fixed).length, 0);

    // 收起全部会清掉本笔记的记录
    p6.settings.fixed['notes/keep.md#abc'] = 1;
    p6.settings.fixed['别的笔记.md#def'] = 1;
    await p6.clearFixedFor('notes/keep.md');
    eq('只清本笔记的', Object.keys(p6.settings.fixed), ['别的笔记.md#def']);
    bx.remove(); bx2.remove();
  }

  console.log('选中即遮（编辑模式，走 CodeMirror 偏移）:');
  {
    eq('Alt+W 绑定到 wrap', makePlugin().actionForCombo('Alt+W'), 'wrap');
    eq('Alt+Shift+W 绑定到 unwrap', makePlugin().actionForCombo('Alt+Shift+W'), 'unwrap');

    const mkCm = (text, from, to) => {
      const cm = {
        text,
        state: { doc: { toString: () => cm.text }, selection: { main: { from, to } } },
        dispatch({ changes }) {
          if (!changes) return;
          cm.text = cm.text.slice(0, changes.from) + changes.insert + cm.text.slice(changes.to);
        },
      };
      return cm;
    };

    // 1) 编辑模式：加遮黑
    const cm1 = mkCm('甲 三次握手 乙', 2, 6);
    const p9 = makePlugin();
    p9.mdView = () => ({ getMode: () => 'source', editor: { getValue: () => cm1.text, cm: cm1 } });
    await p9.wrapSelection();
    eq('编辑模式选中后加了 @@', cm1.text, '甲 @@三次握手@@ 乙');

    // 2) 编辑模式：光标在遮黑里 -> 拆掉
    const cm2 = mkCm('甲 @@三次握手@@ 乙', 6, 6);   // 光标落在 @@…@@ 里面
    const pa = makePlugin();
    pa.mdView = () => ({ getMode: () => 'source', editor: { getValue: () => cm2.text, cm: cm2 } });
    await pa.unwrapSelection();
    eq('编辑器没悬停时退回选区/光标', cm2.text, '甲 三次握手 乙');

    // 2b) 鼠标悬停判定优先于光标
    const cm2b = mkCm('甲 @@一段@@ 乙 @@二段@@ 丙', 0, 0);   // 光标在最前面，选不到任何遮黑
    const pb2 = makePlugin();
    pb2.mdView = () => ({ getMode: () => 'source', editor: { getValue: () => cm2b.text, cm: cm2b } });
    pb2._pointer = { x: 120, y: 80 };
    pb2._idxAt = () => 1;                                     // 假装鼠标停在第 2 段上
    await pb2.unwrapSelection();
    eq('按鼠标悬停的那段拆（不看光标）', cm2b.text, '甲 @@一段@@ 乙 二段 丙');

    // 3) 编辑模式：选中遮黑的一部分（含分隔符）-> 拆掉整段
    const cm3 = mkCm('甲 @@三次握手@@ 乙', 2, 10);
    const pb = makePlugin();
    pb.mdView = () => ({ getMode: () => 'source', editor: { getValue: () => cm3.text, cm: cm3 } });
    await pb.unwrapSelection();
    eq('选中含 @@ 的一段也能拆', cm3.text, '甲 三次握手 乙');

    // 4) 阅读模式：一个字都不改
    const bx = document.createElement('div');
    bx.className = 'markdown-reading-view';
    document.body.insertBefore(bx, document.body.firstChild);
    bx.innerHTML = '<p>甲 @@三次握手@@ 乙</p>';
    const pc = makePlugin();
    let touched = 0;
    pc.app.vault = { read: async () => '甲 @@三次握手@@ 乙', modify: async () => { touched++; } };
    pc.mdView = () => ({ getMode: () => 'preview', editor: { getValue: () => 'x', cm: mkCm('x', 0, 0) } });
    pc.processElement(bx, 'notes/test.md');
    await pc.wrapSelection();
    await pc.unwrapSelection();
    eq('阅读模式下不动文件', touched, 0);
    bx.remove();
  }

  console.log('跳段不会卡在旧写法的 span 上:');
  {
    const bx = document.createElement('div');
    bx.className = 'markdown-reading-view';
    document.body.insertBefore(bx, document.body.firstChild);
    // 中间那个是没有 tabindex 的老写法 span
    bx.innerHTML = '<p>@@甲@@ <span class="xg-blank">乙</span> @@丙@@</p>';
    const pq = makePlugin();
    pq.settings.hotkeys = normalizeHotkeys(null);
    pq.processElement(bx, 'notes/test.md');
    const ss = bx.querySelectorAll('.blank-mask, .xg-blank');
    eq('三个段都在', ss.length, 3);
    eq('老写法 span 补了 tabindex', ss[1].getAttribute('tabindex'), '0');

    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    document.querySelectorAll('.is-active').forEach((n) => n.classList.remove('is-active'));
    pq._lastReadingIndex = null;

    const seen = [];
    for (let k = 0; k < 3; k++) {
      pq.jumpMask(1);
      const act = document.querySelector('.markdown-reading-view .blank-mask.is-active, .markdown-reading-view .xg-blank.is-active');
      seen.push(Array.prototype.indexOf.call(ss, act));
    }
    eq('依次 0→1→2，不原地打转', seen, [0, 1, 2]);
    bx.remove();
  }

  console.log('一键清除全文 @@:');
  {
    const cmS = {
      text: '甲 @@一段@@ 乙 @@二段@@ 丙',
      state: { doc: { toString: () => cmS.text }, selection: { main: { from: 0, to: 0 } } },
      dispatch({ changes }) {
        if (!changes) return;
        const arr = Array.isArray(changes) ? changes.slice().sort((a, b) => b.from - a.from) : [changes];
        for (const c of arr) cmS.text = cmS.text.slice(0, c.from) + c.insert + cmS.text.slice(c.to);
      },
    };
    const pz = makePlugin();
    pz.mdView = () => ({ getMode: () => 'source', editor: { getValue: () => cmS.text, cm: cmS } });
    pz.settings.tags[pz.tagKey('notes/test.md', '一段')] = 2;
    pz.settings.fixed[pz.tagKey('notes/test.md', '二段')] = 1;
    pz.stripMasksCurrentNote();
    eq('全文还原成普通文本', cmS.text, '甲 一段 乙 二段 丙');
    eq('颜色/钉住记录一并清掉', Object.keys(pz.settings.tags).length + Object.keys(pz.settings.fixed).length, 0);

    // 阅读模式下不动文件
    const pr = makePlugin();
    let touched = 0;
    pr.app.vault = { read: async () => '@@a@@', modify: async () => { touched++; } };
    pr.mdView = () => ({ getMode: () => 'preview', editor: { getValue: () => '@@a@@', cm: cmS } });
    pr.stripMasksCurrentNote();
    eq('阅读模式下不改文件', touched, 0);
  }

  console.log('整篇清除钉住 / 颜色:');
  {
    const bx = document.createElement('div');
    bx.className = 'markdown-reading-view';
    document.body.insertBefore(bx, document.body.firstChild);
    bx.innerHTML = '<p>甲 @@第一段@@ 乙 @@第二段@@</p>';
    const p7 = makePlugin();
    p7.processElement(bx, 'notes/test.md');
    const ss = bx.querySelectorAll('.blank-mask');
    const ev = (t) => new window.MouseEvent(t, { bubbles: true });

    ss[0].dispatchEvent(ev('mousedown'));
    ss[0].dispatchEvent(ev('click'));
    ss[1].dispatchEvent(ev('mousedown'));
    ss[1].dispatchEvent(ev('click'));
    eq('两段都钉住', Object.keys(p7.settings.fixed).length, 2);

    p7.unpinCurrentNote();
    eq('整篇取消后 DOM 上没有钉住', bx.querySelectorAll('.is-revealed').length, 0);
    eq('整篇取消后记录清空', Object.keys(p7.settings.fixed).length, 0);

    ss[0].dispatchEvent(ev('mouseenter'));
    await p7.applyTag(3);
    eq('先给一段上色', ss[0].classList.contains('bm-tag-3'), true);
    p7.clearTagsCurrentNote();
    eq('整篇清色后类没了', bx.querySelectorAll('[class*="bm-tag-"]').length, 0);
    eq('整篇清色后记录空', Object.keys(p7.settings.tags).length, 0);
    bx.remove();
  }

  console.log('单击＝钉住（不产生虚线框）、悬停可上色:');
  {
    const bx = document.createElement('div');
    bx.className = 'markdown-reading-view';
    document.body.insertBefore(bx, document.body.firstChild);
    bx.innerHTML = '<p>甲 @@答案一@@ 乙 @@答案二@@</p>';
    const p5 = makePlugin();
    p5.settings.hotkeys = normalizeHotkeys(null);
    p5.processElement(bx, 'notes/click.md');
    const ss = bx.querySelectorAll('.blank-mask');
    const ev = (t) => new window.MouseEvent(t, { bubbles: true });

    ss[0].dispatchEvent(ev('mousedown'));
    ss[0].dispatchEvent(ev('click'));
    eq('单击＝钉住（实线）', ss[0].classList.contains('is-revealed'), true);
    eq('单击不产生虚线框', ss[0].classList.contains('is-active'), false);
    ss[0].dispatchEvent(ev('click'));
    eq('再点一次收回', ss[0].classList.contains('is-revealed'), false);

    // 键盘流留下的虚线，点一下任何一段都应该清干净（两种模式一致）
    ss[0].classList.add('is-active');
    ss[1].dispatchEvent(ev('mousedown'));
    ss[1].dispatchEvent(ev('click'));
    eq('点击后不留虚线（旧的一起清掉）', document.querySelectorAll('.is-active').length, 0);

    ss[1].dispatchEvent(ev('mouseenter'));
    await p5.applyTag(2);
    eq('鼠标停着的那段能上色', ss[1].classList.contains('bm-tag-2'), true);
    eq('上色也不产生虚线框', ss[1].classList.contains('is-active'), false);
    bx.remove();
  }
  eq('提示文案跟随当前快捷键', makePlugin({ hotkeys: normalizeHotkeys({ next: 'Alt+N' }) }).hotkeyLabel('next'), 'Alt+N');

  console.log('标记级数:');
  p2.markActiveReading(spans[2]); // 明确把第三段设为当前段
  await p2.applyTag(2);
  eq('打第 2 级', spans[2].classList.contains('bm-tag-2'), true);
  await p2.applyTag(4); // 默认只有 3 级，4 应被判无效并清除
  eq('超出级数时清除标记', spans[2].classList.contains('bm-tag-2'), false);

  p2.settings.levels = normalizeLevels([{}, {}, {}, {}]);
  await p2.applyTag(4);
  eq('调成 4 级后可以打第 4 级', spans[2].classList.contains('bm-tag-4'), true);

  // 清除
  await p2.applyTag(0);
  eq('Alt+0 清掉颜色', root.querySelectorAll('[class*="bm-tag-"]').length, 0);

console.log('钉住后换色不改钉住的那块:');
{
  const box = document.createElement('div');
  box.className = 'markdown-reading-view';
  document.body.appendChild(box);
  box.innerHTML = '<p>甲 @@一段@@ 乙 @@二段@@ 丙 @@三段@@</p>';
  const ph = makePlugin();
  ph.processElement(box, 'notes/hover.md');
  const sp = box.querySelectorAll('.blank-mask');

  // 模拟：点击钉住第一段（拿到焦点 + 显形）
  document.querySelectorAll('.is-active').forEach((n) => n.classList.remove('is-active'));
  sp[0].focus();
  sp[0].classList.add('is-revealed');
  eq('第一段拿到焦点', document.activeElement === sp[0], true);

  // 鼠标移到第二段上
  ph._hoverSpan = sp[1];
  let cur = ph.locateCurrent();
  eq('当前段就是鼠标停着的那段', !!(cur && cur.element === sp[1]), true);
  eq('内容就是第二段', cur && cur.value, '二段');

  // 鼠标移开：才退回聚焦的那段
  ph._hoverSpan = null;
  cur = ph.locateCurrent();
  eq('鼠标不在遮黑上时退回焦点段', !!(cur && cur.element === sp[0]), true);

  box.remove();
}

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
