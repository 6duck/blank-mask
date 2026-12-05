// 用真的 CodeMirror 6 实例验证编辑模式下的上色：
// 1) Obsidian 的 Editor API 偏移偏小，也不能把颜色打到别的块上
// 2) 上色要当场看得见（源码展开态也要先合上）
// 3) 光标、键盘跳段、"上一次跳到的段"三套坐标必须指向同一块
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', { pretendToBeVisual: true });
const W = dom.window;
for (const k of ['MutationObserver', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'getSelection', 'getComputedStyle', 'HTMLElement', 'Element', 'Node', 'DocumentFragment', 'CustomEvent', 'Event', 'KeyboardEvent', 'MouseEvent', 'IntersectionObserver', 'Range', 'DOMRect', 'Text', 'Window']) if (W[k]) global[k] = W[k];
if (!global.ResizeObserver) global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
W.Range.prototype.getClientRects = () => [];
W.Range.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
global.window = W; global.document = W.document; global.navigator = W.navigator;
global.activeDocument = W.document;   // 插件里用 activeDocument

const viewMod = require('@codemirror/view');
const stateMod = require('@codemirror/state');
const P = require('./main.js');

let pass = 0, fail = 0;
const eq = (name, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + '  期望 ' + JSON.stringify(b) + ' 实际 ' + JSON.stringify(a)); }
};

// 模拟 Obsidian 的 Editor API：偏移故意偏小 4（每个被折叠的 @@ 吃掉 2 个字符）
const drift = { px: 4 };

function mk(doc) {
  const p = Object.create(P.prototype);
  p.settings = Object.assign({}, P.DEFAULT_SETTINGS, {
    levels: P.DEFAULT_LEVELS.slice(0, 6), hotkeys: P.normalizeHotkeys(null), tags: {}, fixed: {},
  });
  p.saveData = async () => {};
  p.app = { workspace: { getActiveFile: () => ({ path: 'notes/cm.md' }) } };
  let view;
  p.mdView = () => ({
    getMode: () => 'source',
    editor: {
      getValue: () => view.state.doc.toString(),
      getCursor: () => ({ line: 0, ch: Math.max(0, view.state.selection.main.head - drift.px) }),
      posToOffset: (pos) => Math.max(0, pos.ch - drift.px),
      cm: view,
    },
  });
  const ext = P.buildEditorExtension(p);
  view = new viewMod.EditorView({
    state: stateMod.EditorState.create({ doc, extensions: ext }),
    parent: document.getElementById('host'),
  });
  p._lastView = view;
  return { p, view };
}

const masks = (view) => Array.from(view.contentDOM.querySelectorAll('.blank-mask')).map((el) => ({
  text: el.textContent, cls: el.className,
}));

(async () => {
  console.log('上色打到光标所在段（不串到别的块）:');
  {
    const doc = '甲 @@甲甲@@ 乙 @@乙乙@@ 丙';
    const { p, view } = mk(doc);
    view.dispatch({ selection: { anchor: doc.indexOf('乙乙') + 1 } });
    await p.applyTag(3);
    eq('数据记在「乙乙」上', p.settings.tags['notes/cm.md#' + P.textHash('乙乙')], 3);
    eq('没记到「甲甲」上', p.settings.tags['notes/cm.md#' + P.textHash('甲甲')], undefined);
    const m = masks(view).filter((x) => x.cls.includes('bm-tag-3'));
    eq('带 bm-tag-3 的块只有一个', m.length, 1);
    eq('而且就是「乙乙」', m[0] && m[0].text, '乙乙');
  }

  console.log('上色后立刻显示成色块:');
  {
    const doc = '甲 @@三次握手@@ 乙';
    const { p, view } = mk(doc);
    view.dispatch({ selection: { anchor: 6 } });
    eq('上色前：光标在段内，源码展开（无遮黑块）', masks(view).length, 0);
    await p.applyTag(2);
    const m = masks(view);
    eq('上色后：出现遮黑块', m.length, 1);
    eq('并且带颜色类', !!(m[0] && m[0].cls.includes('bm-tag-2')), true);
    view.dispatch({ selection: { anchor: 0 } });
    eq('光标移开：保持色块', masks(view)[0].cls.includes('bm-tag-2'), true);
  }

  console.log('点回段内能继续编辑:');
  {
    const doc = '甲 @@三次握手@@ 乙';
    const { p, view } = mk(doc);
    view.dispatch({ selection: { anchor: 6 } });
    await p.applyTag(4);
    view.dispatch({ selection: { anchor: 5 } });
    eq('光标一动就恢复源码（无遮黑块）', masks(view).length, 0);
  }

  console.log('缓存了旧的当前段时，以光标为准:');
  {
    const doc = '甲 @@甲甲@@ 乙 @@乙乙@@ 丙';
    const { p, view } = mk(doc);
    p._editorActiveIndex = 0;
    view.dispatch({ selection: { anchor: doc.indexOf('乙乙') + 1 } });
    await p.applyTag(5);
    eq('颜色落在光标所在段', p.settings.tags['notes/cm.md#' + P.textHash('乙乙')], 5);
    eq('旧的当前段没被改', p.settings.tags['notes/cm.md#' + P.textHash('甲甲')], undefined);
  }

  console.log('键盘跳段时光标跟着走:');
  {
    const doc = '甲 @@甲甲@@ 乙 @@乙乙@@ 丙';
    const { p, view } = mk(doc);
    const ranges = P.findMasks(doc, '@@', '@@');
    view.dispatch({ selection: { anchor: 0 } });
    p.jumpMask(1);
    eq('第一次跳：光标落到第一段开头', view.state.selection.main.head, ranges[0].start);
    p.jumpMask(1);
    eq('第二次跳：光标跟着到第二段开头', view.state.selection.main.head, ranges[1].start);
    await p.applyTag(6);
    eq('接着上色就上这一段', p.settings.tags['notes/cm.md#' + P.textHash('乙乙')], 6);
    eq('第一段没被染色', p.settings.tags['notes/cm.md#' + P.textHash('甲甲')], undefined);
  }

  console.log('鼠标悬停优先（编辑模式一律按鼠标判定）:');
  {
    const doc = '甲 @@甲甲@@ 乙 @@乙乙@@ 丙';
    const { p, view } = mk(doc);
    view.dispatch({ selection: { anchor: doc.indexOf('甲甲') + 1 } });   // 光标在第一段
    p._pointer = { x: 300, y: 200 };
    p._idxAt = () => 1;                                                  // 鼠标停在第二段
    await p.applyTag(3);
    eq('上色按鼠标那段', p.settings.tags['notes/cm.md#' + P.textHash('乙乙')], 3);
    eq('光标那段没被改', p.settings.tags['notes/cm.md#' + P.textHash('甲甲')], undefined);
    // 开合也按鼠标
    const before = p.settings.fixed['notes/cm.md#' + P.textHash('乙乙')];
    p.toggleCurrent();
    eq('开合也按鼠标那段', p.settings.fixed['notes/cm.md#' + P.textHash('乙乙')], before ? undefined : 1);
    p._idxAt = () => -1;                                                 // 鼠标不在遮黑上
    await p.applyTag(2);
    eq('鼠标不在遮黑上时退回光标', p.settings.tags['notes/cm.md#' + P.textHash('甲甲')], 2);
  }

  console.log('');
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('ERROR ' + (e && e.message)); process.exit(1); });
