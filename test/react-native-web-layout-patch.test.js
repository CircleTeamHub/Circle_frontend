const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 网页版卡顿：react-native-web 0.21.2 的 onLayout 靠 ResizeObserver，每个元素单独排一个
// setTimeout 去量（各自强制一次重排、各自触发一次 React 渲染），而且页面被导航器藏起来
// （display:none）时还会给上面每个元素报一次 0×0。实测从会话返回消息列表一次要排 359 个任务。
// patches/react-native-web+0.21.2.patch 改成：一次递交量完、一个任务里派发、藏起来的不报、
// 布局没变的不报。Metro 打网页包读 dist/modules（ESM），jest 读 dist/cjs，两份都要打上。
const pkgDir = path.join(__dirname, '..', 'node_modules', 'react-native-web');
const cjsEntry = path.join(pkgDir, 'dist/cjs/modules/useElementLayout/index.js');

test('both react-native-web builds carry the batched onLayout patch', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '0.21.2', 'react-native-web changed: re-check whether the patch still applies');
  for (const entry of ['dist/modules/useElementLayout/index.js', 'dist/cjs/modules/useElementLayout/index.js']) {
    const source = fs.readFileSync(path.join(pkgDir, entry), 'utf8');
    assert.match(source, /function flushLayouts\(\)/, `${entry} is not patched`);
    assert.doesNotMatch(source, /UIManager\.measure\(node/, `${entry} still measures every node in its own timer`);
  }
});

// —— 行为：把补丁后的 CJS 模块放进一个最小的假 DOM 里跑 ——
let deliver;
let timers;
let useElementLayout;
const realSetTimeout = global.setTimeout;

function element({ left = 0, top = 0, width = 100, height = 40, parent = null, rendered = true } = {}) {
  return {
    nodeType: 1,
    isConnected: true,
    offsetLeft: left,
    offsetTop: top,
    offsetWidth: width,
    offsetHeight: height,
    clientLeft: 0,
    clientTop: 0,
    scrollLeft: 0,
    scrollTop: 0,
    offsetParent: parent,
    parentNode: parent,
    getClientRects: () => (rendered ? [{}] : []),
  };
}

function observe(node) {
  const layouts = [];
  useElementLayout({ current: node }, (event) => layouts.push(event.nativeEvent.layout));
  return layouts;
}

function runTimers() {
  const due = timers;
  timers = [];
  for (const callback of due) callback();
}

beforeEach(() => {
  timers = [];
  global.window = {
    document: { createElement() {} },
    scrollX: 0,
    scrollY: 0,
    ResizeObserver: class {
      constructor(callback) {
        deliver = (nodes) => callback(nodes.map((target) => ({ target })));
      }
      observe() {}
      unobserve() {}
    },
  };
  global.setTimeout = (callback) => timers.push(callback);
  for (const id of Object.keys(require.cache)) {
    if (id.startsWith(pkgDir)) delete require.cache[id];
  }
  // 钩子里的两个 layout effect 在这里直接执行：只关心它挂上去的观察回调。
  const layoutEffect = require.resolve(path.join(pkgDir, 'dist/cjs/modules/useLayoutEffect'));
  require.cache[layoutEffect] = { id: layoutEffect, filename: layoutEffect, loaded: true, exports: (effect) => { effect(); } };
  useElementLayout = require(cjsEntry);
});

afterEach(() => {
  global.setTimeout = realSetTimeout;
  delete global.window;
});

test('one delivery is measured up front and dispatched in a single task', () => {
  const screen = element({ width: 390, height: 844 });
  const list = element({ top: 100, width: 390, height: 700, parent: screen });
  const rows = [0, 1, 2].map((index) => element({ top: index * 72, width: 390, height: 72, parent: list }));
  const layouts = rows.map(observe);

  deliver(rows);
  assert.equal(timers.length, 1, 'every node got its own timer again');
  assert.deepEqual(layouts.flat(), [], 'handlers ran inside the ResizeObserver callback');
  runTimers();
  assert.deepEqual(
    layouts.map(([layout]) => layout),
    rows.map((_, index) => ({ x: 0, y: index * 72, width: 390, height: 72, left: 0, top: 100 + index * 72 })),
  );
});

test('a node inside a hidden screen reports nothing, and nothing again when it comes back unchanged', () => {
  const screen = element({ width: 390, height: 844 });
  const row = element({ top: 72, width: 390, height: 72, parent: screen });
  const layouts = observe(row);
  deliver([row]);
  runTimers();
  assert.equal(layouts.length, 1);

  // 导航器把这一页藏起来：浏览器会递交一次 0×0。
  row.getClientRects = () => [];
  row.offsetWidth = 0;
  row.offsetHeight = 0;
  row.offsetParent = null;
  deliver([row]);
  assert.equal(timers.length, 0, 'a hidden node scheduled a layout');

  // 返回这一页：尺寸和藏起来之前一样，不用再通知一遍。
  row.getClientRects = () => [{}];
  row.offsetWidth = 390;
  row.offsetHeight = 72;
  row.offsetParent = screen;
  deliver([row]);
  runTimers();
  assert.equal(layouts.length, 1, 'an unchanged layout was reported twice');

  row.offsetHeight = 96;
  deliver([row]);
  runTimers();
  assert.deepEqual(layouts[1], { x: 0, y: 72, width: 390, height: 96, left: 0, top: 72 });
});

test('a node removed before the batch runs is skipped', () => {
  const screen = element({ width: 390, height: 844 });
  const row = element({ parent: screen });
  const layouts = observe(row);
  deliver([row]);
  row.isConnected = false;
  runTimers();
  assert.deepEqual(layouts, []);
});

test('a size that changes and changes back before the batch runs is not reported as changed', () => {
  const screen = element({ width: 390, height: 844 });
  const list = element({ width: 390, height: 700, parent: screen });
  const layouts = observe(list);
  deliver([list]);
  runTimers();
  assert.equal(layouts.length, 1);

  // 主线程忙的时候两次递交会挤在同一次派发前面：700 → 400 → 700。
  list.offsetHeight = 400;
  deliver([list]);
  list.offsetHeight = 700;
  deliver([list]);
  assert.equal(timers.length, 1);
  runTimers();
  assert.equal(layouts.length, 1, 'the stale 400 was dispatched after the node had gone back to 700');

  // 停在新尺寸上就照常报，而且报的是最后量到的那一次。
  list.offsetHeight = 400;
  deliver([list]);
  list.offsetHeight = 500;
  deliver([list]);
  runTimers();
  assert.equal(layouts.length, 2);
  assert.equal(layouts[1].height, 500);
});
