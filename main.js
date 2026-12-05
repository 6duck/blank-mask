'use strict';
/* Blank Mask — 遮黑背诵插件  v1.5.0
 * 语法：默认 @@答案@@
 * 显形：悬停＝临时；点击 / Alt+Enter＝固定（可多段）；再触发＝立刻收回
 * 键盘：可在设置里自定，默认 Alt+J/K 跳段、Alt+Enter 开合、Alt+1..6 打标记、Alt+0 清除
 * 当前段：带一圈边框，边框色跟随该段标记色
 * 其他：标记级数与颜色可配置、可选统一宽度、可选打印保留遮黑
 */

let obsidian = null;
try { obsidian = require('obsidian'); } catch { obsidian = null; }
let cmView = null;
let cmState = null;
try { cmView = require('@codemirror/view'); cmState = require('@codemirror/state'); } catch { cmView = null; cmState = null; }

const PluginBase = (obsidian && obsidian.Plugin) || class {};

/** 跟随 Obsidian 界面语言：中文界面出中文，其它一律英文 */
const uiLang = function uiLang() {
  try {
    const ls = window.localStorage.getItem('language');
    if (ls) return String(ls).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  } catch { /* 忽略 */ }
  try {
    if (obsidian && obsidian.moment && typeof obsidian.moment.locale === 'function') {
      return String(obsidian.moment.locale() || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }
  } catch { /* 忽略 */ }
  return 'en';
};

/** 界面文案：中文界面用前者，其余用后者 */
const tr = (zh, en) => (uiLang() === 'zh' ? zh : en);

const LONG_MASK_CHARS = 24;
/** 按住方向键连跳的最小间隔（毫秒）：太快会一眼飞过好几段 */
const NAV_REPEAT_MS = 130;
const MAX_LEVELS = 6;

const DEFAULT_LEVELS = [
  { color: '#c9544f' },
  { color: '#b98524' },
  { color: '#3f7f5f' },
  { color: '#5b7bb5' },
  { color: '#8a6bb0' },
  { color: '#6b8f3f' },
];

// 每个动作可绑两个组合键（主键 / 备用键）
const DEFAULT_HOTKEYS = {
  next: ['Alt+ArrowDown', 'Alt+ArrowRight'],
  prev: ['Alt+ArrowUp', 'Alt+ArrowLeft'],
  toggle: ['Alt+Enter', ''],
  clear: ['Alt+0', ''],
  tag1: ['Alt+1', ''],
  tag2: ['Alt+2', ''],
  tag3: ['Alt+3', ''],
  tag4: ['Alt+4', ''],
  tag5: ['Alt+5', ''],
  tag6: ['Alt+6', ''],
  blur: ['Escape', ''],   // 退出键盘流：清掉当前段边框
  wrap: ['Alt+W', ''],    // 选中文字 -> 加遮黑
  unwrap: ['Alt+Shift+W', ''],   // 选中/当前段 -> 取消遮黑
};

const STYLES = [
  { id: 'solid', label: '纯色块（默认）', labelEn: 'Solid (default)' },
  { id: 'soft', label: '浅底 + 细边', labelEn: 'Soft + thin border' },
  { id: 'dotted', label: '斜纹', labelEn: 'Striped' },
  { id: 'skeleton', label: '骨架条', labelEn: 'Skeleton bars' },
  { id: 'glow', label: '柔光块（边缘羽化）', labelEn: 'Glow (feathered)' },
  { id: 'outline', label: '只描边', labelEn: 'Outline only' },
];
const STYLE_IDS = STYLES.map((s) => s.id);

/** 非法/空的样式值一律退回纯色块 */
const normalizeStyle = function normalizeStyle(v) {
  return STYLE_IDS.indexOf(v) >= 0 ? v : 'solid';
};

const DEFAULT_SETTINGS = {
  syntax: '@@',
  stickyOnClick: true,
  enabled: true,
  maskColorMode: 'theme',
  maskColor: '#3b4252',
  maskStyle: 'solid',
  uniformWidth: false,
  uniformWidthEm: 5,
  printKeepMasked: false,
  levels: DEFAULT_LEVELS.slice(0, 3),
  tags: {},
  fixed: {},   // { "<路径>#<内容哈希>": 1 } 钉住的段，跟 notes 一起持久化
  hotkeys: DEFAULT_HOTKEYS,
};

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const escapeRe = function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

const textHash = function textHash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(36);
};

const resolveMaskColor = function resolveMaskColor(settings) {
  if (!settings || settings.maskColorMode !== 'custom') return null;
  const c = String(settings.maskColor || '').trim();
  return HEX_RE.test(c) ? c : null;
};

/** 规范化标记级数配置：永远是 1..MAX_LEVELS 项，每项有合法颜色 */
const normalizeLevels = function normalizeLevels(levels) {
  const src = Array.isArray(levels) ? levels : [];
  const n = Math.max(1, Math.min(MAX_LEVELS, src.length || 3));
  const out = [];
  for (let i = 0; i < n; i++) {
    const c = src[i] && HEX_RE.test(String(src[i].color || '')) ? src[i].color : DEFAULT_LEVELS[i].color;
    out.push({ color: c });
  }
  return out;
};

const normalizeHotkeys = function normalizeHotkeys(hk) {
  const out = {};
  for (const k of Object.keys(DEFAULT_HOTKEYS)) {
    const src = hk && Object.prototype.hasOwnProperty.call(hk, k) ? hk[k] : null;
    let arr;
    if (Array.isArray(src)) arr = src.slice(0, 2);
    else if (typeof src === 'string') arr = [src, ''];       // 老数据：单个字符串
    else arr = DEFAULT_HOTKEYS[k].slice();
    while (arr.length < 2) arr.push('');
    out[k] = arr.map((v) => (typeof v === 'string' ? v.trim() : ''));
  }
  return out;
};

/** 历史默认键组；用户没改过就升级到当前默认 */
const LEGACY_HOTKEYS = [
  // 1.3–1.9：Alt+J / Alt+K（单键字符串）
  {
    next: 'Alt+J', prev: 'Alt+K', toggle: 'Alt+Enter', clear: 'Alt+0',
    tag1: 'Alt+1', tag2: 'Alt+2', tag3: 'Alt+3', tag4: 'Alt+4', tag5: 'Alt+5', tag6: 'Alt+6',
  },
  // 1.10：Ctrl+方向键
  {
    next: ['Ctrl+ArrowDown', 'Ctrl+ArrowRight'], prev: ['Ctrl+ArrowUp', 'Ctrl+ArrowLeft'],
    toggle: ['Alt+Enter', ''], clear: ['Alt+0', ''],
    tag1: ['Alt+1', ''], tag2: ['Alt+2', ''], tag3: ['Alt+3', ''],
    tag4: ['Alt+4', ''], tag5: ['Alt+5', ''], tag6: ['Alt+6', ''], blur: ['Escape', ''],
  },
];

const same = (a, b) => {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = (Array.isArray(a) ? a : [a]).map((v) => v || '');
    const y = (Array.isArray(b) ? b : [b]).map((v) => v || '');
    while (x.length < 2) x.push('');
    while (y.length < 2) y.push('');
    return x[0] === y[0] && x[1] === y[1];
  }
  return a === b;
};

const isLegacyDefaults = function isLegacyDefaults(hk) {
  if (!hk || typeof hk !== 'object') return false;
  return LEGACY_HOTKEYS.some((set) => Object.keys(set).every((k) => same(hk[k], set[k])));
};

/** 某个动作绑定的所有组合键 */
const hotkeysFor = function hotkeysFor(hk, action) {
  const v = hk && hk[action];
  if (Array.isArray(v)) return v.filter(Boolean);
  return typeof v === 'string' && v ? [v] : [];
};

/** 由键盘事件生成规范化的组合键字符串（用 code，跟键盘布局无关） */
const comboFromEvent = function comboFromEvent(e) {
  const mods = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Meta');
  let key = e.key;
  const code = e.code || '';
  if (code.startsWith('Key')) key = code.slice(3).toUpperCase();
  else if (code.startsWith('Digit')) key = code.slice(5);
  else if (code === 'Space') key = 'Space';
  else if (code === 'NumpadEnter') key = 'Enter';
  else if (['Shift', 'Control', 'Alt', 'Meta'].indexOf(key) >= 0) return '';
  if (key === ' ') key = 'Space';
  if (key && key.length === 1) key = key.toUpperCase();
  mods.push(key);
  return mods.join('+');
};

const findMasks = function findMasks(text, open, close) {
  const out = [];
  if (!text || !open || !close) return out;
  const re = new RegExp(escapeRe(open) + '([^\\n]*?)' + escapeRe(close), 'g');
  let m;
  while ((m = re.exec(text)) !== null) {
    const inner = m[1];
    if (inner.length === 0) continue;
    const start = m.index;
    const end = start + m[0].length;
    out.push({ start, end, innerStart: start + open.length, innerEnd: end - close.length, value: inner });
  }
  return out;
};

/**
 * 把 text[from,to) 变成一段遮黑；与已有遮黑重叠时，先抹掉旧的标记再包新的。
 * 返回 { start, end, insert, cleared }，由调用方一次性替换 text[start,end)。
 */
const planWrap = function planWrap(text, from, to, open, close) {
  if (!text || from == null || to == null) return null;
  let f = Math.min(from, to);
  let t = Math.max(from, to);
  while (f < t && /\s/.test(text[f])) f++;
  while (t > f && /\s/.test(text[t - 1])) t--;
  if (t <= f) return null;

  const ranges = findMasks(text, open, close);
  const hits = ranges.filter((r) => r.start < t && r.end > f);
  let lo = f;
  let hi = t;
  for (const r of hits) { lo = Math.min(lo, r.start); hi = Math.max(hi, r.end); }

  const dels = [];
  for (const r of hits) { dels.push([r.start, r.innerStart]); dels.push([r.innerEnd, r.end]); }
  dels.sort((a, b) => a[0] - b[0]);
  const mapOff = (p) => {
    let d = 0;
    for (const [a, b] of dels) {
      if (b <= p) d += b - a;
      else if (a < p) d += p - a;
    }
    return p - d;
  };

  let inner = '';
  let cur = lo;
  for (const [a, b] of dels) {
    if (a >= lo && b <= hi && b > cur) { inner += text.slice(cur, a); cur = b; }
  }
  inner += text.slice(cur, hi);

  const f2 = mapOff(f) - lo;   // 换算成 inner 内部的下标
  const t2 = mapOff(t) - lo;
  const insert = inner.slice(0, f2) + open + inner.slice(f2, t2) + close + inner.slice(t2);
  return { start: lo, end: hi, insert, wrapped: inner.slice(f2, t2), cleared: hits.map((r) => r.value) };
};

/** 把选区（或光标所在）的遮黑拆掉 */
const planUnwrap = function planUnwrap(text, from, to, open, close) {
  const ranges = findMasks(text, open, close);
  const f = Math.min(from, to);
  const t = Math.max(from, to);
  let hits = ranges.filter((r) => r.start < t && r.end > f);
  if (!hits.length && f === t) hits = ranges.filter((r) => f >= r.start && f <= r.end);
  if (!hits.length) return null;

  let lo = Infinity;
  let hi = -Infinity;
  for (const r of hits) { lo = Math.min(lo, r.start); hi = Math.max(hi, r.end); }

  let inner = '';
  let cur = lo;
  for (const r of hits) {
    inner += text.slice(cur, r.start) + r.value;
    cur = r.end;
  }
  inner += text.slice(cur, hi);
  return { start: lo, end: hi, insert: inner, cleared: hits.map((r) => r.value) };
};

/** 全文去遮黑：返回要删掉的区间（只删标记本身） */
const stripMasks = function stripMasks(text, open, close) {
  const ranges = findMasks(text, open, close);
  const dels = [];
  for (const r of ranges) {
    dels.push({ from: r.start, to: r.innerStart, insert: '' });
    dels.push({ from: r.innerEnd, to: r.end, insert: '' });
  }
  return { changes: dels.sort((a, b) => a.from - b.from), count: ranges.length, values: ranges.map((r) => r.value) };
};

const splitSegments = function splitSegments(text, open, close) {
  const out = [];
  if (!text) return out;
  if (!open || !close) { out.push({ type: 'text', value: text }); return out; }
  let last = 0;
  for (const r of findMasks(text, open, close)) {
    if (r.start > last) out.push({ type: 'text', value: text.slice(last, r.start) });
    out.push({ type: 'mask', value: r.value });
    last = r.end;
  }
  if (!out.length) { out.push({ type: 'text', value: text }); return out; }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
};

const buildEditorExtension = function buildEditorExtension(plugin) {
  if (!cmView || !cmState) return null;
  const { Decoration, ViewPlugin, EditorView } = cmView;
  const { RangeSetBuilder, StateEffect, StateField } = cmState;
  if (!Decoration || !ViewPlugin || !RangeSetBuilder || !StateEffect || !StateField) return null;

  const toggleFixed = StateEffect.define();
  const setFixedSet = StateEffect.define();
  const setMuted = StateEffect.define();
  const setActive = StateEffect.define();
  const bump = StateEffect.define();
  const setTagged = StateEffect.define();

  const fixedField = StateField.define({
    create: () => new Set(),
    update(value, tr) {
      let next = value;
      for (const e of tr.effects) {
        if (e.is(setFixedSet)) next = new Set(e.value);
        else if (e.is(toggleFixed)) {
          if (next === value) next = new Set(value);
          if (e.value === null) next.clear();
          else if (next.has(e.value)) next.delete(e.value);
          else next.add(e.value);
        }
      }
      return next;
    },
  });

  const mutedField = StateField.define({
    create: () => null,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setMuted)) return e.value;
      return value;
    },
  });

  // 刚上色的那一段：光标停在遮黑里时编辑器会把 @@ 展开（看不到颜色），
  // 上色后先合上，光标一移动就恢复成可编辑
  const taggedField = StateField.define({
    create: () => null,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setTagged)) return e.value;
      if (tr.selection) return null;
      return value;
    },
  });

  const activeField = StateField.define({
    create: () => null,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setActive)) return e.value;
      return value;
    },
  });

  const hideDelim = Decoration.replace({});

  const viewPlugin = ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = this.build(view);
      }
      update(update) {
        // 进入/切换笔记：把这笔记里记过的钉住段重新点亮
        const path = plugin.currentPath();
        if (path && plugin._fixedSeedPath !== path) {
          plugin._fixedSeedPath = path;
          const rs = findMasks(update.view.state.doc.toString(), ...plugin.delims());
          const seed = new Set();
          rs.forEach((r, i) => { if (plugin.isFixed(path, r.value)) seed.add(i); });
          if (seed.size) {
            const view = update.view;
            Promise.resolve().then(() => {
              try { view.dispatch({ effects: setFixedSet.of(seed) }); } catch { /* 视图已销毁 */ }
            });
          }
        }
        const st = update.startState, ns = update.state;
        const bumped = update.transactions.some((tr) => tr.effects.some((e) => e.is(bump)));
        const changed =
          ns.field(fixedField) !== st.field(fixedField) ||
          ns.field(mutedField) !== st.field(mutedField) ||
          ns.field(activeField) !== st.field(activeField) ||
          ns.field(taggedField) !== st.field(taggedField);
        if (update.docChanged || update.viewportChanged || update.selectionSet || changed || bumped) {
          this.decorations = this.build(update.view);
        }
      }
      build(view) {
        plugin._lastView = view;
        const builder = new RangeSetBuilder();
        if (!plugin.settings.enabled) return builder.finish();
        const [open, close] = plugin.delims();
        const text = view.state.doc.toString();
        const ranges = findMasks(text, open, close);
        if (!ranges.length) return builder.finish();

        const fixed = view.state.field(fixedField);
        const muted = view.state.field(mutedField);
        const active = view.state.field(activeField);
        const tagged = view.state.field(taggedField);
        const sel = view.state.selection;
        const touched = (a, b) => sel.ranges.some((r) => r.from <= b && r.to >= a);
        const path = plugin.currentPath();

        ranges.forEach((r, i) => {
          const isFixed = fixed.has(i);
          const isActive = i === active;
          const editing = !isFixed && !isActive && i !== muted && i !== tagged && touched(r.start, r.end);
          let cls = 'blank-mask cm-blank-mask';
          if (r.value.length > LONG_MASK_CHARS) cls += ' bm-long';
          const tag = plugin.tagFor(path, r.value);
          if (tag) cls += ' bm-tag-' + tag;
          // 固定态和"当前段"分开标记：当前段靠 .is-active 显形（虚线框），
          // 固定态才是 .is-revealed（实线框）—— 这样按 Alt+Enter 才看得出变化
          if (isFixed) cls += ' is-revealed';
          else if (i === muted) cls += ' hover-muted';
          if (isActive) cls += ' is-active';

          builder.add(r.start, r.innerStart, hideDelim);
          if (!editing) builder.add(r.innerStart, r.innerEnd, Decoration.mark({ class: cls }));
          builder.add(r.innerEnd, r.end, hideDelim);
        });
        return builder.finish();
      }
    },
    { decorations: (v) => v.decorations }
  );

  const idxAt = (view, x, y) => {
    const pos = view.posAtCoords({ x, y });
    if (pos == null) return -1;
    const [open, close] = plugin.delims();
    const ranges = findMasks(view.state.doc.toString(), open, close);
    return ranges.findIndex((r) => pos >= r.start && pos <= r.end);
  };

  const handlers = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (!plugin.settings.stickyOnClick) return false;
      if (event.button !== 0) return false;
      const idx = idxAt(view, event.clientX, event.clientY);
      if (idx === -1) return false;
      const wasFixed = view.state.field(fixedField).has(idx);
      event.preventDefault();
      // 点击＝只管"钉住/收回"，不设当前段：虚线框是键盘流的状态，
      // 两种模式要一致，鼠标点击不该留下它。setActive(null) 顺手清掉之前的虚线。
      // 光标同时跟到点击处：否则它会留在上一块上，后面按颜色键就改错段
      plugin._editorActiveIndex = idx;
      const hit = view.posAtCoords({ x: event.clientX, y: event.clientY });
      view.dispatch({
        ...(hit != null ? { selection: { anchor: hit } } : null),
        effects: [toggleFixed.of(idx), setMuted.of(wasFixed ? idx : null), setActive.of(null)],
      });
      const rs = findMasks(view.state.doc.toString(), ...plugin.delims());
      if (rs[idx]) plugin.setFixed(plugin.currentPath(), rs[idx].value, !wasFixed);
      return true;
    },
    mouseleave() {
      plugin._pointer = null;                                    // 鼠标离开编辑器就不再用旧坐标
      return false;
    },
    mousemove(event, view) {
      plugin._pointer = { x: event.clientX, y: event.clientY };   // 记住鼠标位置，改标记按悬浮判定
      if (view.state.field(mutedField) === null) return false;
      const now = Date.now();
      if (now - (plugin._lastMoveCheck || 0) < 80) return false;
      plugin._lastMoveCheck = now;
      const idx = idxAt(view, event.clientX, event.clientY);
      if (idx !== view.state.field(mutedField)) view.dispatch({ effects: setMuted.of(null) });
      return false;
    },
  });

  plugin._fixedField = fixedField;
  plugin._setFixedSetEffect = setFixedSet;
  plugin._taggedEffect = setTagged;
  plugin._taggedField = taggedField;
  plugin._idxAt = idxAt;
  plugin._fixedEffect = toggleFixed;
  plugin._mutedEffect = setMuted;
  plugin._activeEffect = setActive;
  plugin._bumpEffect = bump;
  return [fixedField, mutedField, activeField, taggedField, viewPlugin, handlers];
};

class BlankMaskPlugin extends PluginBase {
  async onload() {
    const data = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
    this.settings.tags = Object.assign({}, data.tags || {});
    this.settings.fixed = Object.assign({}, data.fixed || {});
    this.settings.hotkeys = normalizeHotkeys(data.hotkeys);
    const migratedHotkeys = isLegacyDefaults(data.hotkeys);
    if (migratedHotkeys) this.settings.hotkeys = normalizeHotkeys({});   // 没改过就吃到新默认
    this.settings.levels = normalizeLevels(data.levels);

    this._fixedEffect = null;
    this._mutedEffect = null;
    this._activeEffect = null;
    this._bumpEffect = null;
    this._lastMoveCheck = 0;
    this._editorActiveIndex = null;
    this._lastReadingIndex = null;

    this.applyBodyState();
    this.registerEvent(
      this.app.workspace.on('file-open', () => {
        this._editorActiveIndex = null;
        this._lastReadingIndex = null;
      })
    );

    this.addSettingTab(new BlankMaskSettingTab(this.app, this));

    this.registerMarkdownPostProcessor((el, ctx) => {
      if (!this.settings.enabled) return;
      this.processElement(el, ctx && ctx.sourcePath);
    });

    try {
      const ext = buildEditorExtension(this);
      if (ext && this.registerEditorExtension) this.registerEditorExtension(ext);
    } catch (e) {
      console.warn('Blank Mask: live-preview extension not loaded; Reading view still works', e);
    }

    // 阅读模式点正文空白处 -> 解除当前段边框，回到纯阅读
    try {
      this.registerDomEvent(activeDocument, 'mousedown', (ev) => {
        const t = ev.target;
        if (!t || !t.closest) return;
        if (t.closest('.blank-mask, .xg-blank')) return;
        if (!this.hasActive()) return;
        this.clearActive(false);
      }, true);
    } catch { /* 忽略 */ }

    // 快捷键：插件自己监听（可在设置里改），Obsidian 命令面板里也保留了同名命令
    // 挂在 window 的捕获阶段，尽量抢在 Obsidian 自己的按键处理之前
    try {
      this.registerDomEvent(
        window,
        'keydown',
        (ev) => this.onKeyDown(ev),
        { capture: true }
      );
    } catch (e) {
      console.warn('Blank Mask: key listener not attached', e);
    }

    this.addCommand({ id: 'next-mask', name: tr('跳到下一个遮黑段', 'Jump to next blank'), callback: () => this.jumpMask(1) });
    this.addCommand({ id: 'prev-mask', name: tr('跳到上一个遮黑段', 'Jump to previous blank'), callback: () => this.jumpMask(-1) });
    this.addCommand({ id: 'toggle-current-mask', name: tr('开合当前遮黑段', 'Toggle current blank'), callback: () => this.toggleCurrent() });
    for (let n = 1; n <= MAX_LEVELS; n++) {
      this.addCommand({ id: 'tag-mask-' + n, name: tr('给当前段打标记 ', 'Tag current blank with colour ') + n, callback: () => this.applyTag(n) });
    }
    this.addCommand({ id: 'clear-mask-tag', name: tr('清除当前段标记', 'Clear colour of current blank'), callback: () => this.applyTag(0) });
    this.addCommand({ id: 'toggle-reveal-all', name: tr('掀开 / 遮住全部', 'Reveal all / cover all'), callback: () => this.toggleRevealAll() });
    this.addCommand({ id: 'clear-fixed', name: tr('收起全部固定显形', 'Cover all pinned blanks'), callback: () => this.clearFixed() });
    this.addCommand({ id: 'exit-keyboard-flow', name: tr('退出键盘流（清掉当前段边框）', 'Leave keyboard mode'), callback: () => this.clearActive(false) });
    this.addCommand({ id: 'wrap-selection', name: tr('把选中文本设为遮黑', 'Wrap selection in blank markers'), editorCallback: (e) => this.wrapSelection(e) });
    this.addCommand({ id: 'unwrap-selection', name: tr('把选中文本取消遮黑', 'Remove blank markers from selection'), editorCallback: (e) => this.unwrapSelection(e) });

    this.addCommand({ id: 'unpin-note', name: tr('本篇笔记：取消全部钉住（恢复全遮）', 'This note: cover all pinned blanks'), callback: () => this.unpinCurrentNote() });
    this.addCommand({ id: 'clear-tags-note', name: tr('本篇笔记：清除全部颜色标记', 'This note: clear all colour tags'), callback: () => this.clearTagsCurrentNote() });
    this.addCommand({ id: 'reset-note', name: tr('本篇笔记：钉住和颜色全清', 'This note: clear pins and colour tags'), callback: () => this.resetCurrentNote() });
    this.addCommand({ id: 'strip-masks-note', name: tr('本篇笔记：清除全部 @@（还原文档）', 'This note: remove every @@ marker'), callback: () => this.stripMasksCurrentNote() });

    this.addRibbonIcon('eye-off', tr('Blank Mask：掀开 / 遮住全部', 'Blank Mask: reveal all / cover all'), () => this.toggleRevealAll());

    // 旧默认键一次性升级到新的 Ctrl+方向键，避免老配置把新默认盖住
    if (migratedHotkeys) {
      try { await this.saveData(this.settings); } catch (e) { console.warn('Blank Mask: hotkey migration not saved', e); }
    }
  }

  onunload() {
    activeDocument.body.classList.remove('blank-mask-reveal-all', 'blank-mask-uniform', 'blank-mask-print-keep');
    STYLE_IDS.forEach((id) => activeDocument.body.classList.remove('blank-mask-style-' + id));
    ['--blank-mask-color', '--blank-mask-uniform-width'].forEach((v) => activeDocument.body.style.removeProperty(v));
    for (let i = 1; i <= MAX_LEVELS; i++) activeDocument.body.style.removeProperty('--bm-tag-' + i + '-color');
  }

  // ---------- 快捷键 ----------
  onKeyDown(ev) {
    if (ev.isComposing) return;
    const t = ev.target;
    if (t && t.tagName && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;   // 设置页录制框别抢
    if (!this.mdView()) return;
    const combo = comboFromEvent(ev);
    if (!combo) return;
    const action = this.actionForCombo(combo);
    if (!action) return;
    // 退出键盘流的键：没东西可清就放行，别把 Esc 拦死
    if (action === 'blur' && !this.hasAnythingToClear()) return;

    const isNav = action === 'next' || action === 'prev';
    const now = Date.now();
    if (ev.repeat) {
      // 开合、打标记这些重复按会连发一串，直接忽略
      if (!isNav) return;
      // 按住方向键连续跳：节流一下，否则一秒钟能飞过十几段
      if (now - (this._lastNavAt || 0) < NAV_REPEAT_MS) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
    }
    if (isNav) this._lastNavAt = now;

    ev.preventDefault();
    ev.stopPropagation();
    this.runAction(action);
  }

  actionForCombo(combo) {
    const hk = this.settings.hotkeys;
    const keys = ['next', 'prev', 'toggle', 'clear', 'blur', 'wrap', 'unwrap'];
    for (let n = 1; n <= MAX_LEVELS; n++) keys.push('tag' + n);
    for (const k of keys) {
      if (hotkeysFor(hk, k).indexOf(combo) >= 0) return k;
    }
    return null;
  }

  runAction(action) {
    if (action === 'next') return this.jumpMask(1);
    if (action === 'prev') return this.jumpMask(-1);
    if (action === 'toggle') return this.toggleCurrent();
    if (action === 'clear') return this.applyTag(0);
    if (action === 'blur') return this.clearActive();
    if (action === 'wrap') return this.wrapSelection(this.activeEditorOrNull());
    if (action === 'unwrap') return this.unwrapSelection(this.activeEditorOrNull());
    const m = /^tag(\d)$/.exec(action);
    if (m) return this.applyTag(Number(m[1]));
  }

  // ---------- 状态 ----------
  /** 所有窗口的 <body>：主窗口 + 弹出窗口，样式变量要在每个窗口里各设一遍 */
  allBodies() {
    const list = [];
    const push = (d) => {
      if (!d || !d.body || list.indexOf(d.body) >= 0) return;
      list.push(d.body);
    };
    push(activeDocument);
    try {
      this.app.workspace.iterateAllLeaves((leaf) => {
        const el = leaf && leaf.view && leaf.view.containerEl;
        if (el && el.ownerDocument) push(el.ownerDocument);
      });
    } catch {
      /* 没有 workspace（测试环境）就只管主窗口 */
    }
    return list;
  }

  applyBodyState() {
    const s = this.settings;
    const style = normalizeStyle(s.maskStyle);
    const color = resolveMaskColor(s);
    const levels = normalizeLevels(s.levels);
    const width = (Number(s.uniformWidthEm) || 5) + 'em';

    this.allBodies().forEach((b) => {
      b.classList.toggle('blank-mask-uniform', !!s.uniformWidth);
      b.classList.toggle('blank-mask-print-keep', !!s.printKeepMasked);
      STYLE_IDS.forEach((id) => b.classList.remove('blank-mask-style-' + id));
      b.classList.add('blank-mask-style-' + style);
      b.style.setProperty('--blank-mask-uniform-width', width);
      if (color) b.style.setProperty('--blank-mask-color', color);
      else b.style.removeProperty('--blank-mask-color');
      for (let i = 1; i <= MAX_LEVELS; i++) {
        const lv = levels[i - 1];
        if (lv) b.style.setProperty('--bm-tag-' + i + '-color', lv.color);
        else b.style.removeProperty('--bm-tag-' + i + '-color');
      }
    });
  }

  currentPath() {
    const f = this.app && this.app.workspace ? this.app.workspace.getActiveFile() : null;
    return f ? f.path : '';
  }

  isFixed(path, value) {
    return !!this.settings.fixed[this.tagKey(path, value)];
  }

  async setFixed(path, value, on) {
    const key = this.tagKey(path, value);
    if (on) this.settings.fixed[key] = 1;
    else delete this.settings.fixed[key];
    try { await this.saveData(this.settings); } catch (e) { console.warn('Blank Mask: could not save pinned state', e); }
  }

  tagKey(path, value) {
    return path + '#' + textHash(value);
  }

  levelCount() {
    return normalizeLevels(this.settings.levels).length;
  }

  tagFor(path, value) {
    const t = this.settings.tags[this.tagKey(path, value)];
    return t >= 1 && t <= this.levelCount() ? t : 0;
  }

  async setTag(path, value, n) {
    const key = this.tagKey(path, value);
    if (n >= 1 && n <= this.levelCount()) this.settings.tags[key] = n;
    else delete this.settings.tags[key];
    await this.saveData(this.settings);
  }

  delims() {
    let s = (this.settings.syntax || '@@').trim();
    if (s.length === 0) s = '@@';
    if (s.length > 8) s = s.slice(0, 8);
    return [s, s];
  }

  // ---------- 阅读模式 ----------
  readingSpans() {
    const nodes = activeDocument.querySelectorAll('.markdown-reading-view .blank-mask, .markdown-reading-view .xg-blank');
    return Array.prototype.filter.call(nodes, (el) => el.isConnected);
  }

  markActiveReading(el) {
    activeDocument.querySelectorAll('.blank-mask.is-active, .xg-blank.is-active').forEach((n) => n.classList.remove('is-active'));
    if (el) {
      el.classList.add('is-active');
      this._lastReadingIndex = this.readingSpans().indexOf(el);
    }
  }

  currentReadingSpan(spans) {
    // 先认"上一次标记出来的当前段"：焦点可能停在不可聚焦的元素上，
    // 按焦点算会导致跳段原地打转（旧写法的 <span class="xg-blank"> 就是这种情况）
    const ai = spans.findIndex((s) => s.classList.contains('is-active'));
    if (ai >= 0) return ai;
    const i = spans.indexOf(activeDocument.activeElement);
    if (i >= 0) return i;
    return this._lastReadingIndex != null && this._lastReadingIndex < spans.length ? this._lastReadingIndex : -1;
  }

  // ---------- 键盘流 ----------
  jumpMask(dir) {
    const view = this.mdView();
    const mode = view && view.getMode ? view.getMode() : null;
    const useReading = !view || !view.editor || mode === 'preview';

    if (useReading) {
      const spans = this.readingSpans();
      if (!spans.length) return;
      let i = this.currentReadingSpan(spans);
      i = i < 0 ? this.firstVisibleReadingIndex(spans, dir) : (i + dir + spans.length) % spans.length;
      const el = spans[i];
      this.markActiveReading(el);
      if (el.focus) el.focus({ preventScroll: true });
      this.placeReadingEl(el);
      return;
    }

    const ed = this.activeEditor();
    const ranges = findMasks(this.editorText(ed), ...this.delims());
    if (!ranges.length) return;
    let cur = this.hoverIndex(ed);
    if (cur < 0) cur = this.indexAtCursor(ed, ranges);
    if (cur < 0) {
      const a = this._editorActiveIndex;
      if (a != null && a >= 0 && a < ranges.length) cur = a;
    }
    const i = cur < 0
      ? this.firstVisibleEditorIndex(this._lastView || ed.cm, ed, ranges, dir)
      : (cur + dir + ranges.length) % ranges.length;
    this.setEditorActive(i, ed, ranges);
  }

  /** 阅读模式：窗口内第一段（往前则最后一段）；都不在窗口里才退回全文首/尾 */
  firstVisibleReadingIndex(spans, dir) {
    const h = window.innerHeight || activeDocument.documentElement.clientHeight || 800;
    const visible = [];
    for (let i = 0; i < spans.length; i++) {
      const r = spans[i].getBoundingClientRect();
      if (r.bottom > 0 && r.top < h) visible.push(i);
    }
    if (visible.length) return dir > 0 ? visible[0] : visible[visible.length - 1];
    return dir > 0 ? 0 : spans.length - 1;
  }

  /** 实时预览：同样取窗口内第一段（往前则最后一段） */
  firstVisibleEditorIndex(cm, ed, ranges, dir) {
    if (!cm || !cm.coordsAtPos || !cm.scrollDOM) return dir > 0 ? 0 : ranges.length - 1;
    const box = cm.scrollDOM.getBoundingClientRect();
    const visible = [];
    for (let i = 0; i < ranges.length; i++) {
      try {
        const c = cm.coordsAtPos(ed.offsetToPos(ranges[i].innerStart));
        if (c && c.bottom > box.top && c.top < box.bottom) visible.push(i);
      } catch { /* 跳过取不到坐标的段 */ }
    }
    if (visible.length) return dir > 0 ? visible[0] : visible[visible.length - 1];
    return dir > 0 ? 0 : ranges.length - 1;
  }

  /**
   * 阅读模式定位：只有目标落在视口下 1/3（或干脆在视口外）时才滚，
   * 滚就把它送到视口上 1/3 的位置；已经在视口上半部就一动不动。
   */
  placeReadingEl(el) {
    const h = window.innerHeight || activeDocument.documentElement.clientHeight || 800;
    const rect = el.getBoundingClientRect();
    const comfortable = rect.top >= 0 && rect.bottom <= h && rect.top < h * 0.66;
    if (comfortable) return;
    const scroller = this.scrollParent(el);
    if (!scroller) return;
    try {
      const sRect = scroller.getBoundingClientRect();
      const top = rect.top - sRect.top + scroller.scrollTop - scroller.clientHeight / 3;
      scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    } catch {
      /* 拿不到滚动容器就算了，不滚动也不影响功能 */
    }
  }

  scrollParent(node) {
    let p = node.parentElement;
    while (p && p !== activeDocument.body) {
      const st = window.getComputedStyle ? window.getComputedStyle(p) : null;
      if (st && /(auto|scroll)/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 4) return p;
      p = p.parentElement;
    }
    return activeDocument.scrollingElement || activeDocument.documentElement || null;
  }

  /** 视口中央最近的那一段，作为"当前段"的兜底 */
  nearestVisibleSpan() {
    const spans = this.readingSpans();
    if (!spans.length) return null;
    const h = window.innerHeight || activeDocument.documentElement.clientHeight || 800;
    let best = null;
    let bestD = Infinity;
    for (const el of spans) {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > h) continue;
      const d = Math.abs((r.top + r.bottom) / 2 - h / 2);
      if (d < bestD) { bestD = d; best = el; }
    }
    return best || spans[0];
  }

  /** 鼠标悬停的那一段：编辑模式下改标记一律按鼠标判定 */
  hoverIndex(ed) {
    const cm = this.cmOf(ed);
    const pt = this._pointer;
    if (!cm || !pt || !this._idxAt) return -1;
    try {
      const i = this._idxAt(cm, pt.x, pt.y);
      return i == null ? -1 : i;
    } catch {
      return -1;
    }
  }

  indexAtCursor(ed, ranges) {
    if (!ed) return -1;
    const list = ranges || findMasks(this.editorText(ed), ...this.delims());
    const off = this.cursorOffset(ed, list);
    if (off == null) return -1;
    return list.findIndex((r) => off >= r.start && off <= r.end);
  }

  /** 编辑器里的正文：优先取 CodeMirror 文档（与装饰器看到的是同一份文本） */
  editorText(ed) {
    const cm = this.cmOf(ed);
    if (cm) return cm.state.doc.toString();
    return ed ? ed.getValue() : '';
  }

  /** 光标偏移：优先取 CodeMirror 的选区头，拿不到才退回 Obsidian API */
  cursorOffset(ed, ranges) {
    const cm = this.cmOf(ed);
    if (cm) return cm.state.selection.main.head;
    if (!ed || !ed.getCursor) return null;
    const list = ranges || findMasks(ed.getValue(), ...this.delims());
    const off = ed.posToOffset(ed.getCursor());
    if (list.length && (off > list[list.length - 1].end + 2 || off < 0)) {
      // 明显偏小（被折叠的 @@ 吃掉位移），按行内大致位置兜底
      return null;
    }
    return off;
  }

  setEditorActive(i, ed, ranges) {
    ed = ed || this.activeEditor();
    if (!ed) return;
    const cm = this.cmOf(ed);
    ranges = ranges || findMasks(this.editorText(ed), ...this.delims());
    const r = ranges[i];
    if (!r) return;
    this._editorActiveIndex = i;

    if (cm && this._activeEffect) {
      const effects = [this._activeEffect.of(i)];
      const scrollEff = this.scrollEffectFor(cm, r.innerStart);
      if (scrollEff) effects.push(scrollEff);
      // 光标跟到这一段的开头：保证"当前段"和光标永远指同一块
      cm.dispatch({ effects, selection: { anchor: r.start } });
      return;
    }
    ed.setCursor(ed.offsetToPos(r.innerStart));
  }

  /** 实时预览定位：目标在视口上半部就不滚；否则滚到视口 1/3 处 */
  scrollEffectFor(view, pos) {
    if (!cmView || !cmView.EditorView || !cmView.EditorView.scrollIntoView) return null;
    try {
      const dom = view.scrollDOM;
      const coords = view.coordsAtPos(pos);
      if (!dom || !coords) return null;
      const rect = dom.getBoundingClientRect();
      const vh = rect.height || dom.clientHeight || 800;
      const rel = coords.top - rect.top;
      if (rel >= 0 && rel < vh * 0.66) return null;
      return cmView.EditorView.scrollIntoView(pos, { y: 'start', yMargin: Math.round(vh / 3) });
    } catch {
      return null;
    }
  }

  mdView() {
    if (!obsidian || !obsidian.MarkdownView) return null;
    return this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
  }

  activeEditor() {
    const view = this.mdView();
    if (!view || !view.editor) return null;
    if (view.getMode && view.getMode() === 'preview') return null;
    return view.editor;
  }

  locateCurrent() {
    const spans = this.readingSpans();
    // 1) 鼠标停着的那一段，阅读模式同样优先：
    //    钉住一个块会让它拿到焦点，如果先看焦点，换色就会改到钉住的那块上
    const hovered = this._hoverSpan;
    if (hovered && hovered.isConnected) {
      const i = spans.indexOf(hovered);
      if (i >= 0) return { kind: 'reading', index: i, element: hovered, value: hovered.textContent };
    }
    // 2) 键盘流选中的当前段
    const activeEl = activeDocument.querySelector('.markdown-reading-view .blank-mask.is-active, .markdown-reading-view .xg-blank.is-active');
    if (activeEl) {
      const i = spans.indexOf(activeEl);
      if (i >= 0) return { kind: 'reading', index: i, element: activeEl, value: activeEl.textContent };
    }
    // 3) 点过 / 聚焦的那一段
    const ri = spans.indexOf(activeDocument.activeElement);
    if (ri >= 0) return { kind: 'reading', index: ri, element: spans[ri], value: spans[ri].textContent };

    const ed = this.activeEditor();
    if (!ed) return null;
    const ranges = findMasks(this.editorText(ed), ...this.delims());
    // 编辑模式一律按鼠标判定：鼠标停在哪段就是哪段；
    // 鼠标不在遮黑上才看光标，最后才退回"上一次跳到的段"
    let idx = this.hoverIndex(ed);
    if (idx < 0) idx = this.indexAtCursor(ed, ranges);
    if (idx < 0) {
      const a = this._editorActiveIndex;
      if (a != null && a >= 0 && ranges[a]) idx = a;
    }
    if (idx < 0 || !ranges[idx]) return null;
    return { kind: 'editor', index: idx, value: ranges[idx].value, range: ranges[idx] };
  }

  /** 某个动作当前绑的主键文案，用于提示语 */
  hotkeyLabel(action) {
    const keys = hotkeysFor(this.settings.hotkeys, action);
    return keys.length ? keys[0] : tr('未设置', 'not set');
  }

  /** 有没有"当前段"（发亮的虚线框） */
  hasActive() {
    if (this._editorActiveIndex != null && this._editorActiveIndex >= 0) return true;
    return !!activeDocument.querySelector('.blank-mask.is-active, .xg-blank.is-active');
  }

  /** 有没有钉住的段 */
  hasFixed() {
    const cm = this._lastView;
    if (cm && this._fixedField) {
      try { const set = cm.state.field(this._fixedField); if (set && set.size) return true; } catch { /* 忽略 */ }
    }
    return !!activeDocument.querySelector('.blank-mask.is-revealed, .xg-blank.is-revealed');
  }

  hasAnythingToClear() {
    return this.hasActive() || this.hasFixed();
  }

  /**
   * 退出键盘流：先清当前段的虚线框；没有当前段了再按一次，就把钉住的也收起来。
   * unpin=false 时只清当前段（点正文空白处用）。
   */
  clearActive(unpin = true) {
    let had = false;

    const spans = this.readingSpans();
    for (const s of spans) {
      if (s.classList.contains('is-active')) { s.classList.remove('is-active'); had = true; }
    }
    if (this._lastReadingIndex != null) { this._lastReadingIndex = null; had = true; }

    const cm = this._lastView;
    if (cm && this._activeEffect && this._editorActiveIndex != null) {
      try { cm.dispatch({ effects: this._activeEffect.of(null) }); } catch { /* 忽略 */ }
      had = true;
    }
    this._editorActiveIndex = null;

    const ae = activeDocument.activeElement;
    if (ae && ae.classList && (ae.classList.contains('blank-mask') || ae.classList.contains('xg-blank')) && ae.blur) {
      ae.blur();
    }

    if (!had && unpin && this.hasFixed()) this.clearFixed();
  }

  toggleCurrent() {
    let cur = this.locateCurrent();
    if (!cur) {
      // 没有"当前段"时，退而求其次：收口到视口最中间那一段，别让按键空转
      const el = this.nearestVisibleSpan();
      if (el) {
        this.markActiveReading(el);
        cur = { kind: 'reading', index: this.readingSpans().indexOf(el), element: el, value: el.textContent };
      }
    }
    if (!cur) {
      this.jumpMask(1);
      return;
    }
    if (cur.kind === 'reading') {
      const el = cur.element;
      this.markActiveReading(el);
      const willFix = !el.classList.contains('is-revealed');
      el.classList.toggle('is-revealed', willFix);
      this.setFixed(el.dataset.bmPath || this.currentPath(), el.textContent, willFix);
      if (!willFix) {
        el.classList.add('hover-muted');
        const unmute = () => { el.classList.remove('hover-muted'); el.removeEventListener('mouseleave', unmute); };
        el.addEventListener('mouseleave', unmute);
      }
      return;
    }
    const ed = this.activeEditor();
    const cm = this.cmOf(ed);
    let idx = this.hoverIndex(ed);
    if (idx < 0) idx = this.indexAtCursor(ed);
    if (idx < 0) {
      const a = this._editorActiveIndex;
      if (a != null && a >= 0) idx = a;
    }
    if (idx < 0) return;
    this._editorActiveIndex = idx;
    const ranges = findMasks(this.editorText(ed), ...this.delims());
    if (ranges[idx]) this.setFixed(this.currentPath(), ranges[idx].value, !this.isFixed(this.currentPath(), ranges[idx].value));
    if (cm && this._fixedEffect) {
      cm.dispatch({ effects: this._fixedEffect.of(idx) });
    } else if (obsidian && obsidian.Notice) {
      new obsidian.Notice(tr('这个视图拿不到编辑器实例，请切到阅读模式，或在实时预览里直接点一下遮黑块', 'No editor instance in this view — switch to Reading view, or click a blank in Live Preview'));
    }
  }

  async applyTag(n) {
    let cur = this.locateCurrent();
    if (!cur) {
      const el = this.nearestVisibleSpan();
      if (el) cur = { kind: 'reading', index: this.readingSpans().indexOf(el), element: el, value: el.textContent };
    }
    if (!cur) {
      if (obsidian && obsidian.Notice) {
        new obsidian.Notice(tr('先把光标/指针放到某个遮黑段上（' + this.hotkeyLabel('next') + ' 可跳段）', 'Put the pointer on a blank first (' + this.hotkeyLabel('next') + ' jumps between blanks)'));
      }
      return;
    }
    const max = this.levelCount();
    const level = n >= 1 && n <= max ? n : 0;
    const path = (cur.kind === 'reading' && cur.element && cur.element.dataset.bmPath)
      ? cur.element.dataset.bmPath
      : this.currentPath();
    await this.setTag(path, cur.value, level);

    if (cur.kind === 'reading') {
      const el = cur.element;
      for (let i = 1; i <= MAX_LEVELS; i++) el.classList.remove('bm-tag-' + i);
      if (level) el.classList.add('bm-tag-' + level);
      this._lastReadingIndex = this.readingSpans().indexOf(el);   // 记住，但不画虚线框
    } else {
      const ed = this.activeEditor();
      const cm = this._lastView || (ed && ed.cm);
      if (cm && this._bumpEffect) {
        const effects = [this._bumpEffect.of(null)];
        if (this._taggedEffect && cur.index != null) effects.push(this._taggedEffect.of(cur.index));
        cm.dispatch({ effects });
      }
    }
    if (obsidian && obsidian.Notice) {
      const brief = String(cur.value || '').slice(0, 14) + (String(cur.value || '').length > 14 ? '…' : '');
      new obsidian.Notice(level ? tr('已标记为第 ' + level + ' 级：' + brief, 'Level ' + level + ': ' + brief) : tr('已清除标记：' + brief, 'Colour cleared: ' + brief));
    }
  }

  toggleRevealAll() {
    const on = activeDocument.body.classList.toggle('blank-mask-reveal-all');
    if (obsidian && obsidian.Notice) new obsidian.Notice(on ? tr('已掀开全部遮黑（再点收回）', 'All blanks revealed (click again to cover)') : tr('已恢复遮盖', 'Blanks covered again'));
  }

  clearFixed() {
    activeDocument
      .querySelectorAll('.blank-mask.is-revealed, .xg-blank.is-revealed, .hover-muted')
      .forEach((el) => el.classList.remove('is-revealed', 'hover-muted'));
    if (this._fixedEffect) {
      const leaves = this.app.workspace.getLeavesOfType('markdown');
      for (const leaf of leaves) {
        const cm = leaf.view && leaf.view.editor && leaf.view.editor.cm;
        if (cm && cm.dispatch) {
          const effects = [this._fixedEffect.of(null)];
          if (this._mutedEffect) effects.push(this._mutedEffect.of(null));
          cm.dispatch({ effects });
        }
      }
    }
    this.clearFixedFor(this.currentPath());
    this.saveData(this.settings).catch(() => {});
    this.notice(tr('已收起全部固定显形', 'All pinned blanks covered'));
  }

  notice(msg) {
    if (obsidian && obsidian.Notice) new obsidian.Notice(msg);
  }

  /** 实时预览里有编辑器；纯阅读模式返回 null */
  activeEditorOrNull() {
    const view = this.mdView();
    if (!view || !view.editor) return null;
    // 阅读模式（preview）下编辑器光标跟 DOM 选区不同步，别用它算偏移，
    // 交给下面的 DOM 选区路径，否则永远算到 0/0、什么都不发生
    if (view.getMode && view.getMode() === 'preview') return null;
    return view.editor;
  }

  selOffsets(ed) {
    try {
      const a = ed.posToOffset(ed.getCursor('from'));
      const b = ed.posToOffset(ed.getCursor('to'));
      return { from: Math.min(a, b), to: Math.max(a, b) };
    } catch { return null; }
  }

  async forgetMasks(path, values) {
    let hit = false;
    for (const v of values || []) {
      const k = this.tagKey(path, v);
      if (this.settings.tags[k] != null) { delete this.settings.tags[k]; hit = true; }
      if (this.settings.fixed[k] != null) { delete this.settings.fixed[k]; hit = true; }
    }
    if (hit) {
      try { await this.saveData(this.settings); } catch (e) { console.warn('Blank Mask: save failed', e); }
    }
  }

  applyPlanToEditor(ed, plan, path) {
    ed.replaceRange(plan.insert, ed.offsetToPos(plan.start), ed.offsetToPos(plan.end));
    this.forgetMasks(path, plan.cleared);
  }

  /** 拿到当前编辑器背后的 CodeMirror 视图（取偏移最准的一条路） */
  cmOf(ed) {
    try {
      const view = this.mdView();
      const cm = (view && view.editor && view.editor.cm) || this._lastView;
      if (cm && cm.state && cm.state.doc && cm.dispatch) return cm;
    } catch { /* 忽略 */ }
    return null;
  }

  /** 统一取"要改的那段文字 + 选区偏移"；拿不到返回 null */
  editTarget(ed) {
    const cm = this.cmOf(ed);
    if (cm) {
      const m = cm.state.selection.main;
      return { cm, text: cm.state.doc.toString(), from: m.from, to: m.to };
    }
    if (!ed || !ed.getValue) return null;
    const a = ed.posToOffset(ed.getCursor('from'));
    const b = ed.posToOffset(ed.getCursor('to'));
    return { cm: null, ed, text: ed.getValue(), from: Math.min(a, b), to: Math.max(a, b) };
  }

  applyPlan(target, plan, path) {
    if (target.cm) {
      target.cm.dispatch({ changes: { from: plan.start, to: plan.end, insert: plan.insert } });
    } else {
      const ed = target.ed;
      ed.replaceRange(plan.insert, ed.offsetToPos(plan.start), ed.offsetToPos(plan.end));
    }
    this.forgetMasks(path, plan.cleared);
  }

  /** 选中文字 -> 加遮黑（与旧遮黑重叠时先拆旧的，再包新的）。只在编辑模式下改文件 */
  async wrapSelection(ed) {
    ed = ed === undefined ? this.activeEditorOrNull() : ed;
    if (!ed) { this.notice(tr('加遮黑只在编辑模式（实时预览 / 源码）下可用', 'Adding masks works in editor views only (Live Preview / Source)')); return; }
    try {
      const [open, close] = this.delims();
      const target = this.editTarget(ed);
      if (!target) { this.notice(tr('拿不到编辑器内容，请切到编辑模式再试', 'Could not read the editor — switch to an editor view and try again')); return; }
      const plan = planWrap(target.text, target.from, target.to, open, close);
      if (!plan) { this.notice(tr('先在编辑模式里选中要遮黑的文字', 'Select the text to mask in an editor first')); return; }
      this.applyPlan(target, plan, this.currentPath());
      this.notice(tr('已加遮黑：', 'Masked: ') + this.brief([plan.wrapped]));
    } catch (e) {
      console.error('Blank Mask: masking failed', e);
      this.notice(tr('加遮黑失败：', 'Could not mask: ') + (e && e.message ? e.message : e));
    }
  }

  /** 按鼠标悬停位置找到那一段遮黑 */
  maskAtPointer(cm) {
    if (!cm || !this._pointer || !this._idxAt) return null;
    try {
      const idx = this._idxAt(cm, this._pointer.x, this._pointer.y);
      if (idx < 0) return null;
      const ranges = findMasks(cm.state.doc.toString(), ...this.delims());
      return ranges[idx] || null;
    } catch { return null; }
  }

  /** 鼠标悬停的那段 -> 拆掉遮黑（不看光标）。只在编辑模式下改文件 */
  async unwrapSelection(ed) {
    ed = ed === undefined ? this.activeEditorOrNull() : ed;
    if (!ed) { this.notice(tr('取消遮黑只在编辑模式（实时预览 / 源码）下可用', 'Removing masks works in editor views only (Live Preview / Source)')); return; }
    try {
      const [open, close] = this.delims();
      const target = this.editTarget(ed);
      if (!target) { this.notice(tr('拿不到编辑器内容，请切到编辑模式再试', 'Could not read the editor — switch to an editor view and try again')); return; }

      const hovered = this.maskAtPointer(target.cm);
      let plan = null;
      if (hovered) plan = planUnwrap(target.text, hovered.start, hovered.end, open, close);
      if (!plan) plan = planUnwrap(target.text, target.from, target.to, open, close);   // 没悬停在段上时才看选区
      if (!plan) { this.notice(tr('把鼠标移到要取消的那段遮黑上再按（或选中它）', 'Hover the blank you want to unmask, then press again (or select it)')); return; }

      this.applyPlan(target, plan, this.currentPath());
      this.notice(tr('已取消遮黑：', 'Unmasked: ') + this.brief(plan.cleared));
    } catch (e) {
      console.error('Blank Mask: unmasking failed', e);
      this.notice(tr('取消遮黑失败：', 'Could not unmask: ') + (e && e.message ? e.message : e));
    }
  }

  /** 提示语里用的短文案 */
  brief(values) {
    const v = (values || []).map((x) => String(x).trim());
    if (!v.length) return '';
    if (v.length === 1) return v[0].length > 14 ? v[0].slice(0, 14) + '…' : v[0];
    return tr(v.length + ' 处', v.length + (v.length === 1 ? ' blank' : ' blanks'));
  }

  // ---------- 整篇：清除 / 恢复 ----------
  countKeys(map, path) {
    const prefix = (path || '') + '#';
    return Object.keys(map).filter((k) => k.indexOf(prefix) === 0).length;
  }

  clearFixedFor(path) {
    const prefix = (path || '') + '#';
    let n = 0;
    for (const k of Object.keys(this.settings.fixed)) {
      if (k.indexOf(prefix) === 0) { delete this.settings.fixed[k]; n++; }
    }
    return n;
  }

  unpinCurrentNote() {
    const path = this.currentPath();
    const n = this.countKeys(this.settings.fixed, path);
    activeDocument.querySelectorAll('.blank-mask.is-revealed, .xg-blank.is-revealed')
      .forEach((el) => el.classList.remove('is-revealed'));
    const cm = this._lastView;
    if (cm && this._setFixedSetEffect) {
      try { cm.dispatch({ effects: this._setFixedSetEffect.of(new Set()) }); } catch { /* 忽略 */ }
    }
    this.clearFixedFor(path);
    this.saveData(this.settings).catch(() => {});
    this.notice(n ? tr('已取消本篇 ' + n + ' 段钉住，恢复全遮', 'Cleared ' + n + ' pin(s) in this note') : tr('本篇没有钉住的段', 'No pinned blanks in this note'));
  }

  clearTagsCurrentNote() {
    const path = this.currentPath();
    const prefix = path + '#';
    let n = 0;
    for (const k of Object.keys(this.settings.tags)) {
      if (k.indexOf(prefix) === 0) { delete this.settings.tags[k]; n++; }
    }
    activeDocument.querySelectorAll('.blank-mask, .xg-blank').forEach((el) => {
      for (let i = 1; i <= MAX_LEVELS; i++) el.classList.remove('bm-tag-' + i);
    });
    const cm = this._lastView;
    if (cm && this._bumpEffect) { try { cm.dispatch({ effects: this._bumpEffect.of(null) }); } catch { /* 忽略 */ } }
    this.saveData(this.settings).catch(() => {});
    this.notice(n ? tr('已清除本篇 ' + n + ' 处颜色标记', 'Cleared ' + n + ' colour tag(s) in this note') : tr('本篇没有颜色标记', 'No colour tags in this note'));
  }

  resetCurrentNote() {
    this.unpinCurrentNote();
    this.clearTagsCurrentNote();
  }

  /** 把本篇所有 @@ 去掉，还原成普通文档（编辑模式，Ctrl+Z 可撤销） */
  stripMasksCurrentNote() {
    const ed = this.activeEditorOrNull();
    if (!ed) { this.notice(tr('清除全部 @@ 只在编辑模式下可用（阅读模式不改文件）', 'Removing every @@ works in editor views only (Reading view never edits the file)')); return; }
    try {
      const [open, close] = this.delims();
      const target = this.editTarget(ed);
      if (!target) { this.notice(tr('拿不到编辑器内容，请切到编辑模式再试', 'Could not read the editor — switch to an editor view and try again')); return; }
      const res = stripMasks(target.text, open, close);
      if (!res.count) { this.notice(tr('这篇没有遮黑标记', 'No masks in this note')); return; }

      if (target.cm) {
        target.cm.dispatch({ changes: res.changes });
      } else {
        const eds = target.ed;
        for (let i = res.changes.length - 1; i >= 0; i--) {
          const c = res.changes[i];
          eds.replaceRange(c.insert, eds.offsetToPos(c.from), eds.offsetToPos(c.to));
        }
      }
      this.forgetMasks(this.currentPath(), res.values);
      this.notice(tr('已清除 ' + res.count + ' 处遮黑，Ctrl+Z 可撤销', 'Removed ' + res.count + ' mask(s) — Ctrl+Z to undo'));
    } catch (e) {
      console.error('Blank Mask: removing masks failed', e);
      this.notice(tr('清除失败：', 'Failed: ') + (e && e.message ? e.message : e));
    }
  }

  // ---------- 阅读模式渲染 ----------
  processElement(el, sourcePath) {
    if (!el) return;
    const path = sourcePath || this.currentPath();

    el.querySelectorAll('.xg-blank').forEach((node) => {
      if (path) node.dataset.bmPath = path;
      if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '0');
      if (!node.getAttribute('role')) node.setAttribute('role', 'button');
      if (path && this.isFixed(path, node.textContent || '')) node.classList.add('is-revealed');
      this.bindMask(node, path);
    });

    const [open, close] = this.delims();
    const walker = activeDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('code, pre, .math, .xg-blank, .blank-mask, .math-block')) return NodeFilter.FILTER_REJECT;
        return node.nodeValue && node.nodeValue.indexOf(open) !== -1
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });

    const targets = [];
    while (walker.nextNode()) targets.push(walker.currentNode);
    for (const node of targets) this.splitTextNode(node, open, close, path);
  }

  splitTextNode(node, open, close, path) {
    const text = node.nodeValue || '';
    const segs = splitSegments(text, open, close);
    if (!segs.some((s) => s.type === 'mask')) return;

    const frag = activeDocument.createDocumentFragment();
    for (const seg of segs) {
      if (seg.type === 'text') frag.appendChild(activeDocument.createTextNode(seg.value));
      else frag.appendChild(this.createMask(seg.value, path));
    }
    if (node.parentNode) node.parentNode.replaceChild(frag, node);
  }

  createMask(content, path) {
    const span = activeDocument.createElement('span');
    let cls = 'blank-mask';
    if (content.length > LONG_MASK_CHARS) cls += ' bm-long';
    const tag = this.tagFor(path || this.currentPath(), content);
    if (tag) cls += ' bm-tag-' + tag;
    span.className = cls;
    span.setAttribute('role', 'button');
    span.setAttribute('tabindex', '0');
    span.textContent = content;
    if (path) span.dataset.bmPath = path;
    if (path && this.isFixed(path, content)) span.classList.add('is-revealed');   // 重开笔记还在
    this.bindMask(span, path);
    return span;
  }

  bindMask(span, path) {
    if (span.dataset && span.dataset.blankMaskBound === '1') return;
    if (span.dataset) span.dataset.blankMaskBound = '1';
    span.classList.add('is-clickable');

    span.addEventListener('mouseenter', () => { this._hoverSpan = span; });
    span.addEventListener('mouseleave', () => { if (this._hoverSpan === span) this._hoverSpan = null; });

    const unmute = () => {
      span.classList.remove('hover-muted');
      span.removeEventListener('mouseleave', unmute);
    };
    const toggle = () => {
      const willFix = !span.classList.contains('is-revealed');
      span.classList.toggle('is-revealed', willFix);
      this.setFixed(span.dataset.bmPath || this.currentPath(), span.textContent, willFix);   // 记住，下次打开还亮着
      if (willFix) {
        span.classList.remove('hover-muted');
      } else {
        span.classList.add('hover-muted');
        span.addEventListener('mouseleave', unmute);
      }
    };

    span.addEventListener('click', (evt) => {
      if (!this.settings.stickyOnClick) return;
      evt.preventDefault();
      evt.stopPropagation();
      // 只记住这一段（给 Alt+Enter、上色用），不产生 is-active：
      // 虚线框是"键盘流当前段"的标记，鼠标点击不该留下它，之前的也一并清掉
      activeDocument.querySelectorAll('.blank-mask.is-active, .xg-blank.is-active')
        .forEach((n) => n.classList.remove('is-active'));
      this._lastReadingIndex = this.readingSpans().indexOf(span);
      toggle();
    });

    span.addEventListener('keydown', (evt) => {
      if (!this.settings.stickyOnClick) return;
      // 带修饰键的组合（Alt+Enter 之类）交给全局快捷键处理，这里不碰，
      // 否则会和全局处理各切一次、互相抵消
      if (evt.altKey || evt.ctrlKey || evt.metaKey) return;
      if (evt.key === 'Enter' || evt.key === ' ') {
        evt.preventDefault();
        toggle();
      }
    });
  }
}

/** 快捷键录制输入框：主键 + 备用键 */
const makeHotkeyRecorder = function makeHotkeyRecorder(S, containerEl, label, desc, plugin, key) {
  const slot = (idx) => (t) => {
    const cur = () => {
      const arr = plugin.settings.hotkeys[key] || [];
      return (arr[idx] || '').trim();
    };
    const ph = idx === 0 ? tr('主键：点这里再按键', 'Primary: click, then press') : tr('备用键（可留空）', 'Backup (optional)');
    t.setPlaceholder(ph);
    t.setValue(cur());
    t.inputEl.readOnly = true;
    t.inputEl.addEventListener('focus', () => {
      t.inputEl.value = '';
      t.inputEl.placeholder = tr('按下组合键…（Esc 清空）', 'Press a key combo… (Esc clears)');
    });
    t.inputEl.addEventListener('blur', () => {
      t.inputEl.placeholder = ph;
      t.inputEl.value = cur();
    });
    t.inputEl.addEventListener('keydown', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const arr = (plugin.settings.hotkeys[key] || []).slice();
      while (arr.length < 2) arr.push('');
      if (ev.key === 'Escape') {
        arr[idx] = '';
      } else {
        const combo = comboFromEvent(ev);
        if (!combo) return;
        arr[idx] = combo;
      }
      plugin.settings.hotkeys[key] = arr;
      await plugin.saveData(plugin.settings);
      t.inputEl.value = arr[idx];
      t.inputEl.blur();
    });
  };
  return new S(containerEl).setName(label).setDesc(desc).addText(slot(0)).addText(slot(1));
};

class BlankMaskSettingTab extends (obsidian ? obsidian.PluginSettingTab : class {}) {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  async save() {
    await this.plugin.saveData(this.plugin.settings);
    this.plugin.applyBodyState();
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    const S = obsidian.Setting;
    const p = this.plugin;

    const ver = (p.manifest && p.manifest.version) || '?';
    containerEl.createEl('p', {
      text:
        'Blank Mask v' + ver +
        tr(' · 命令面板里搜「本篇」可以找到按笔记清除的四条命令',
           ' · search "This note" in the command palette for the per-note commands'),
      attr: { style: 'opacity:.7;font-size:12px;margin:0 0 6px' },
    });

    new S(containerEl)
      .setName(tr('启用', 'Enable'))
      .setDesc(tr('关闭后不再渲染新的遮黑块（已渲染的保持原样）。',
                  'When off, new blanks stop being rendered (already rendered ones stay as they are).'))
      .addToggle((t) =>
        t.setValue(p.settings.enabled).onChange(async (v) => {
          p.settings.enabled = v;
          await this.save();
        })
      );

    new S(containerEl)
      .setName(tr('点击固定显形', 'Click to pin'))
      .setDesc(tr('开：点一下固定展开，可同时固定多段，再点立刻收回。关：只能用悬停临时查看。',
                  'On: a click pins a blank open, several can stay open, click again to cover. Off: hovering is the only way to peek.'))
      .addToggle((t) =>
        t.setValue(p.settings.stickyOnClick).onChange(async (v) => {
          p.settings.stickyOnClick = v;
          await this.save();
        })
      );

    new S(containerEl)
      .setName(tr('遮黑标记', 'Mask marker'))
      .setDesc(tr('成对使用的标记，默认 @@。不要用 | 系列符号：Markdown 表格会把它当列分隔符。',
                  'The pair of characters wrapped around an answer, default @@. Avoid | — Markdown tables treat it as a column separator.'))
      .addText((t) =>
        t
          .setPlaceholder('@@')
          .setValue(p.settings.syntax)
          .onChange(async (v) => {
            p.settings.syntax = (v || '@@').trim() || '@@';
            await this.save();
          })
      );

    // ---------- 样式 ----------
    new S(containerEl)
      .setName(tr('遮盖样式', 'Cover style'))
      .setDesc(tr('纯色块遮得最死；浅底、斜纹、骨架条更轻；柔光块边缘羽化；只描边几乎不占视觉。改完立刻生效。',
                  'Solid hides the most; soft, striped and skeleton are lighter; glow feathers the edges; outline barely shows. Applies immediately.'))
      .addDropdown((d) => {
        STYLES.forEach((st) => d.addOption(st.id, tr(st.label, st.labelEn)));
        d.setValue(normalizeStyle(p.settings.maskStyle)).onChange(async (v) => {
          p.settings.maskStyle = normalizeStyle(v);
          await this.save();
          this.plugin.applyBodyState();
        });
      });

    // ---------- 颜色 ----------
    new S(containerEl)
      .setName(tr('遮黑块颜色', 'Blank colour'))
      .setDesc(tr('「跟随正文文字色」＝深色主题出浅色块、浅色主题出深色块。',
                  'Follow text colour: light blocks on dark themes, dark blocks on light themes.'))
      .addDropdown((d) =>
        d
          .addOption('theme', tr('跟随正文文字色', 'Follow text colour'))
          .addOption('custom', tr('自定义颜色', 'Custom colour'))
          .setValue(p.settings.maskColorMode === 'custom' ? 'custom' : 'theme')
          .onChange(async (v) => {
            p.settings.maskColorMode = v;
            await this.save();
            this.display();
          })
      );

    const picker = new S(containerEl)
      .setName(tr('自定义颜色', 'Custom colour'))
      .setDesc(tr('仅在上一项选「自定义颜色」时生效。',
                  'Only used when the option above is set to Custom colour.'));
    const applyColor = async (value) => {
      p.settings.maskColor = value;
      p.settings.maskColorMode = 'custom';
      await this.save();
    };
    if (typeof picker.addColorPicker === 'function') {
      picker.addColorPicker((cp) => {
        cp.setValue(p.settings.maskColor || '#3b4252').onChange(applyColor);
        cp.setDisabled && cp.setDisabled(p.settings.maskColorMode !== 'custom');
      });
    } else {
      picker.addText((t) =>
        t
          .setPlaceholder('#3b4252')
          .setValue(p.settings.maskColor || '')
          .onChange(async (v) => {
            const c = String(v || '').trim();
            if (HEX_RE.test(c)) await applyColor(c);
          })
      );
    }

    // ---------- 标记级数 ----------
    const levels = normalizeLevels(p.settings.levels);
    new S(containerEl)
      .setName(tr('标记级数', 'Colour levels'))
      .setDesc(tr('可用的颜色标记档数（1–6）。调小后多出来的标记不再显示，但数据保留。',
                  'How many colour levels to use (1–6). Lowering it hides the extra levels but keeps their data.'))
      .addDropdown((d) => {
        for (let i = 1; i <= MAX_LEVELS; i++) {
          d.addOption(String(i), tr(String(i) + ' 级', String(i) + (i === 1 ? ' level' : ' levels')));
        }
        d.setValue(String(levels.length)).onChange(async (v) => {
          const n = Number(v);
          const cur = normalizeLevels(p.settings.levels);
          const next = [];
          for (let i = 0; i < n; i++) next.push(cur[i] || DEFAULT_LEVELS[i]);
          p.settings.levels = next;
          await this.save();
          this.display();
        });
      });

    for (let i = 1; i <= levels.length; i++) {
      const idx = i - 1;
      const row = new S(containerEl)
        .setName(tr('第 ' + i + ' 级颜色', 'Level ' + i + ' colour'))
        .setDesc(tr('快捷键：', 'Hotkey: ') + (hotkeysFor(p.settings.hotkeys, 'tag' + i).join(' / ') || tr('未设置', 'not set')));
      const setLevelColor = async (value) => {
        const cur = normalizeLevels(p.settings.levels);
        cur[idx] = { color: HEX_RE.test(String(value)) ? value : DEFAULT_LEVELS[idx].color };
        p.settings.levels = cur;
        await this.save();
      };
      if (typeof row.addColorPicker === 'function') {
        row.addColorPicker((cp) => cp.setValue(levels[idx].color).onChange(setLevelColor));
      } else {
        row.addText((t) =>
          t.setValue(levels[idx].color).onChange(async (v) => {
            const c = String(v || '').trim();
            if (HEX_RE.test(c)) await setLevelColor(c);
          })
        );
      }
    }

    // ---------- 统一宽度 ----------
    new S(containerEl)
      .setName(tr('统一遮黑宽度', 'Uniform blank width'))
      .setDesc(tr('短答案的遮黑块统一成同样宽度，免得看长短猜答案。超过 ' + LONG_MASK_CHARS + ' 字的长段不参与。显形时会临时恢复自然宽度。',
                  'Give short blanks the same width so their length does not give the answer away. Blanks longer than ' + LONG_MASK_CHARS + ' characters keep their natural width, and revealing restores it temporarily.'))
      .addToggle((t) =>
        t.setValue(!!p.settings.uniformWidth).onChange(async (v) => {
          p.settings.uniformWidth = v;
          await this.save();
        })
      );

    new S(containerEl)
      .setName(tr('统一宽度（em）', 'Uniform width (em)'))
      .setDesc(tr('默认 5，建议 3–12。', 'Default 5, 3–12 recommended.'))
      .addText((t) =>
        t.setValue(String(p.settings.uniformWidthEm || 5)).onChange(async (v) => {
          const n = Math.max(1, Math.min(20, Number(v) || 5));
          p.settings.uniformWidthEm = n;
          await this.save();
        })
      );

    // ---------- 打印 ----------
    new S(containerEl)
      .setName(tr('打印时保留遮黑', 'Keep blanks when printing'))
      .setDesc(tr('关（默认）：导出 PDF / 打印时自动显形。开：打印保留黑条，适合印练习卷。',
                  'Off (default): blanks reveal when exporting to PDF or printing. On: print solid blocks, useful for printed worksheets.'))
      .addToggle((t) =>
        t.setValue(!!p.settings.printKeepMasked).onChange(async (v) => {
          p.settings.printKeepMasked = v;
          await this.save();
        })
      );

    // ---------- 快捷键 ----------
    containerEl.createEl('h3', {
      text: tr('快捷键（点输入框后直接按组合键；右边是备用键，Esc 清空）',
               'Hotkeys (click a field and press the combo; the second field is a backup, Esc clears)'),
    });
    makeHotkeyRecorder(S, containerEl, tr('跳到下一个遮黑段', 'Jump to next blank'),
      tr('默认 Alt+↓ / Alt+→', 'Default Alt+↓ / Alt+→'), p, 'next');
    makeHotkeyRecorder(S, containerEl, tr('跳到上一个遮黑段', 'Jump to previous blank'),
      tr('默认 Alt+↑ / Alt+←', 'Default Alt+↑ / Alt+←'), p, 'prev');
    makeHotkeyRecorder(S, containerEl, tr('开合当前遮黑段', 'Toggle current blank'),
      tr('默认 Alt+Enter', 'Default Alt+Enter'), p, 'toggle');
    for (let i = 1; i <= levels.length; i++) {
      makeHotkeyRecorder(S, containerEl, tr('标记 ' + i + ' 级', 'Colour level ' + i),
        tr('默认 Alt+' + i, 'Default Alt+' + i), p, 'tag' + i);
    }
    makeHotkeyRecorder(S, containerEl, tr('清除标记', 'Clear colour'),
      tr('默认 Alt+0', 'Default Alt+0'), p, 'clear');
    makeHotkeyRecorder(S, containerEl, tr('退出键盘流（清掉当前段边框）', 'Leave keyboard mode'),
      tr('默认 Esc；再按一次收起所有钉住的段', 'Default Esc; press again to cover all pinned blanks'), p, 'blur');
    makeHotkeyRecorder(S, containerEl, tr('把选中文字设为遮黑', 'Wrap selection in blanks'),
      tr('默认 Alt+W；与已有遮黑重叠时先拆旧的再包新的', 'Default Alt+W; overlapping masks are replaced'), p, 'wrap');
    makeHotkeyRecorder(S, containerEl, tr('取消遮黑（鼠标悬停 / 选中）', 'Unmask (hover / selection)'),
      tr('默认 Alt+Shift+W', 'Default Alt+Shift+W'), p, 'unwrap');

    new S(containerEl)
      .setName(tr('恢复默认快捷键', 'Reset hotkeys'))
      .addButton((b) =>
        b.setButtonText(tr('恢复', 'Reset')).onClick(async () => {
          p.settings.hotkeys = normalizeHotkeys({});
          await this.save();
          this.display();
        })
      );

    // ---------- 预览 ----------
    const preview = containerEl.createDiv({ cls: 'blank-mask-color-preview' });
    preview.setText(tr('预览：', 'Preview: '));
    for (let i = 1; i <= levels.length; i++) {
      const d = preview.createSpan({ cls: 'blank-mask bm-tag-' + i });
      d.setText(tr('第' + i + '级', 'L' + i));
      d.addEventListener('click', () => d.classList.toggle('is-revealed'));
      preview.appendText(' ');
    }
    const plain = preview.createSpan({ cls: 'blank-mask' });
    plain.setText(tr('无标记', 'no tag'));
    plain.addEventListener('click', () => plain.classList.toggle('is-revealed'));

    // ---------- 清除标记 ----------
    new S(containerEl)
      .setName(tr('清除全部颜色标记', 'Clear all colour tags'))
      .setDesc(tr('把本插件记录的所有段落标记清空（不能撤销）。',
                  'Removes every colour tag this plugin remembers (cannot be undone).'))
      .addButton((b) =>
        b.setButtonText(tr('清除', 'Clear')).onClick(async () => {
          p.settings.tags = {};
          await this.save();
          activeDocument.querySelectorAll('[class*="bm-tag-"]').forEach((el) => {
            for (let i = 1; i <= MAX_LEVELS; i++) el.classList.remove('bm-tag-' + i);
          });
          if (obsidian && obsidian.Notice) {
            new obsidian.Notice(tr('已清除全部颜色标记', 'All colour tags cleared'));
          }
        })
      );
  }
}

module.exports = BlankMaskPlugin;
module.exports.default = BlankMaskPlugin;
module.exports.findMasks = findMasks;
module.exports.splitSegments = splitSegments;
module.exports.escapeRe = escapeRe;
module.exports.textHash = textHash;
module.exports.comboFromEvent = comboFromEvent;
module.exports.resolveMaskColor = resolveMaskColor;
module.exports.normalizeLevels = normalizeLevels;
module.exports.normalizeHotkeys = normalizeHotkeys;
module.exports.hotkeysFor = hotkeysFor;
module.exports.planWrap = planWrap;
module.exports.planUnwrap = planUnwrap;
module.exports.stripMasks = stripMasks;
module.exports.isLegacyDefaults = isLegacyDefaults;
module.exports.normalizeStyle = normalizeStyle;
module.exports.STYLES = STYLES;
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
module.exports.DEFAULT_LEVELS = DEFAULT_LEVELS;
module.exports.LONG_MASK_CHARS = LONG_MASK_CHARS;
module.exports.MAX_LEVELS = MAX_LEVELS;
module.exports.uiLang = uiLang;
module.exports.tr = tr;
module.exports.buildEditorExtension = buildEditorExtension;
module.exports.BlankMaskSettingTab = BlankMaskSettingTab;
