// 设置页双语自测：用假的 obsidian 模块把 display() 真跑一遍，
// 确认英文界面出英文、中文界面出中文
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'https://example.com' });
const W = dom.window;
global.window = W;
global.document = W.document;
global.activeDocument = W.document;   // 插件里用 activeDocument
global.navigator = W.navigator;

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); }
};

// ---- Obsidian 的 DOM 便捷方法垫片 ----
const HP = W.HTMLElement.prototype;
HP.setText = function (t) { this.textContent = String(t); return this; };
HP.appendText = function (t) { this.appendChild(document.createTextNode(String(t))); return this; };
HP.empty = function () { while (this.firstChild) this.removeChild(this.firstChild); };
HP.createEl = function (tag, o) {
  const el = document.createElement(tag || 'div');
  if (o && o.cls) el.className = o.cls;
  if (o && o.text) el.textContent = o.text;
  this.appendChild(el);
  return el;
};
HP.createDiv = function (o) { return this.createEl('div', o); };
HP.createSpan = function (o) { return this.createEl('span', o); };

// ---- 假 obsidian ----
class FakeSetting {
  constructor(el) { this.el = el.createDiv(); }
  setName(t) { this.el.createDiv({ cls: 'name', text: t }); return this; }
  setDesc(t) { this.el.createDiv({ cls: 'desc', text: t }); return this; }
  addToggle(cb) {
    cb({ setValue() { return this; }, onChange() { return this; } });
    return this;
  }
  addText(cb) {
    cb({
      inputEl: document.createElement('input'),
      setPlaceholder() { return this; },
      setValue() { return this; },
      onChange() { return this; },
    });
    return this;
  }
  addDropdown(cb) {
    const d = {
      addOption(v, label) { this.el2 = this.el2 || []; this.el2.push(label); return this; },
      setValue() { return this; },
      onChange() { return this; },
    };
    cb(d);
    return this;
  }
  addColorPicker(cb) {
    cb({ setValue() { return this; }, onChange() { return this; }, setDisabled() { return this; } });
    return this;
  }
  addButton(cb) {
    cb({ setButtonText() { return this; }, onClick() { return this; } });
    return this;
  }
}
const obsidianStub = {
  Plugin: class {},
  PluginSettingTab: class {
    constructor(app, plugin) {
      this.app = app;
      this.plugin = plugin;
      this.containerEl = document.createElement('div');
    }
  },
  Setting: FakeSetting,
  Notice: class { constructor(msg) { (global.__notices = global.__notices || []).push(msg); } },
  moment: { locale: () => 'en' },
};

const Module = require('module');
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'obsidian') return obsidianStub;
  return origLoad.apply(this, arguments);
};

const main = require('./main.js');

function makePlugin() {
  const p = new main();
  p.manifest = { version: '1.0.0' };
  p.settings = Object.assign({}, main.DEFAULT_SETTINGS, {
    levels: main.DEFAULT_LEVELS.slice(0, 6),
    hotkeys: main.normalizeHotkeys(null),
    tags: {},
    fixed: {},
  });
  p.saveData = async () => {};
  p.applyBodyState = () => {};
  p.app = { workspace: { on: () => ({}), getActiveFile: () => null } };
  return p;
}

function renderSettings(lang) {
  W.localStorage.setItem('language', lang);
  const tab = new main.BlankMaskSettingTab({ workspace: {} }, makePlugin());
  tab.display();
  return tab.containerEl.textContent;
}

console.log('英文界面:');
const en = renderSettings('en');
ok('有 Enable', en.indexOf('Enable') >= 0);
ok('有 Cover style', en.indexOf('Cover style') >= 0);
ok('有 Hotkeys', en.indexOf('Hotkeys') >= 0);
ok('有 Keep blanks when printing', en.indexOf('Keep blanks when printing') >= 0);
ok('不该出现中文「启用」', en.indexOf('启用') < 0);

console.log('中文界面:');
const zh = renderSettings('zh-CN');
ok('有 启用', zh.indexOf('启用') >= 0);
ok('有 遮盖样式', zh.indexOf('遮盖样式') >= 0);
ok('有 快捷键', zh.indexOf('快捷键') >= 0);
ok('不该出现 Enable', zh.indexOf('Enable') < 0);

console.log('命令名跟着语言走:');
W.localStorage.setItem('language', 'en');
ok('英文命令名', main.tr('跳到下一个遮黑段', 'Jump to next blank') === 'Jump to next blank');

console.log('');
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
