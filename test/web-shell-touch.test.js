const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 网页版在手机上要有 App 的手感：长按一行会话 / 一条消息是呼出菜单，不能把那行字选中、
// 弹出系统的拷贝气泡；双击不放大，点按不用等「是不是双击」。这些只能写在外壳的全局样式里
// （public/index.html，见 test/web-boot-splash.test.js 对外壳位置的说明）。
const shell = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const coarse = /@media \(pointer: coarse\) \{([\s\S]*?)\n      \}\n/.exec(shell)?.[1] ?? '';

test('double-tap zoom is off for the whole page', () => {
  assert.match(shell, /\n      html \{\s*touch-action: manipulation;\s*\}/);
});

test('touch screens do not select text or show the system callout on a long press', () => {
  const body = /body \{([^}]*)\}/.exec(coarse)?.[1] ?? '';
  assert.match(body, /-webkit-user-select: none;/);
  assert.match(body, /[^-]user-select: none;/);
  assert.match(body, /-webkit-touch-callout: none;/);
});

test('text fields and the note editor stay selectable, and mouse users keep text selection', () => {
  const fields = /input,\s*textarea,\s*\[contenteditable\] \{([^}]*)\}/.exec(coarse)?.[1] ?? '';
  assert.match(fields, /-webkit-user-select: text;/);
  assert.match(fields, /[^-]user-select: text;/);
  // 整份外壳里 user-select: none 只出现在触屏那一段：电脑上要能拖选复制。
  assert.equal(shell.split('user-select: none').length, coarse.split('user-select: none').length);
});

test('note content opts back into selection: there is no other way to copy text out of a note', () => {
  const body = fs.readFileSync(path.join(__dirname, '..', 'src/features/notes/components/NoteDocumentBody.tsx'), 'utf8');
  assert.match(body, /Platform\.select\(\{ web: \{ userSelect: 'text' as const \} \}\)/);
  assert.match(body, /documentHeader: \{[^}]*\.\.\.webSelectable/);
  assert.match(body, /\n  row: \{[^}]*\.\.\.webSelectable/);
});
