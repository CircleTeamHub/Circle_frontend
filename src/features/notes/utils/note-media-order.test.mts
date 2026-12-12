import test from 'node:test';
import assert from 'node:assert/strict';
import { reorderMediaWithinBlock } from './note-media-order.ts';

// 11.16 测试清单第 20 条:同一组里的图片/视频能换顺序,别的组不受影响,保存顺序跟着变。

const item = (clientId: string, sortOrder: number) => ({ clientId, sortOrder });

test('reorders one block in place and leaves other blocks where they were', () => {
  // a1 a2 a3 是一组,b1 是另一组夹在中间。
  const items = [item('a1', 0), item('b1', 1), item('a2', 2), item('a3', 3)];
  const next = reorderMediaWithinBlock(items, ['a3', 'a1', 'a2']);
  assert.deepEqual(next.map((entry) => entry.clientId), ['a3', 'b1', 'a1', 'a2']);
  assert.deepEqual(next.map((entry) => entry.sortOrder), [0, 1, 2, 3]);
});

test('ignores ids that are no longer in the list', () => {
  const items = [item('a1', 0), item('a2', 1)];
  const next = reorderMediaWithinBlock(items, ['gone', 'a2', 'a1']);
  assert.deepEqual(next.map((entry) => entry.clientId), ['a2', 'a1']);
});

test('does not mutate the input', () => {
  const items = [item('a1', 0), item('a2', 1)];
  reorderMediaWithinBlock(items, ['a2', 'a1']);
  assert.deepEqual(items, [item('a1', 0), item('a2', 1)]);
});
