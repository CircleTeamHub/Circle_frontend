import test from 'node:test';
import assert from 'node:assert/strict';
import { filterNotesByQuery, groupNotesByCity } from './group-notes-by-city.ts';

// 11.16 测试清单第 32 条:群笔记页要能按地址搜、按城市分组。

const note = (id: string, city: string | null, extra: Record<string, string | null> = {}) => ({
  id,
  title: `笔记 ${id}`,
  city,
  locationLabel: null as string | null,
  contentPreview: null as string | null,
  ...extra,
});
const ids = (notes: { id: string }[]) => notes.map((item) => item.id);

test('an empty query keeps every note in its original order', () => {
  const notes = [note('a', '上海'), note('b', null)];
  assert.deepEqual(ids(filterNotesByQuery(notes, '  ')), ['a', 'b']);
});

test('the query matches title, city, address and text, ignoring case', () => {
  const notes = [
    note('title', null, { title: 'Weekend Badminton' }),
    note('city', '杭州'),
    note('address', null, { locationLabel: '静安店 上海市静安区南京西路 1 号' }),
    note('text', null, { contentPreview: '周六下午开场' }),
    note('none', '北京'),
  ];
  assert.deepEqual(ids(filterNotesByQuery(notes, 'badminton')), ['title']);
  assert.deepEqual(ids(filterNotesByQuery(notes, '杭州')), ['city']);
  assert.deepEqual(ids(filterNotesByQuery(notes, '南京西路')), ['address']);
  assert.deepEqual(ids(filterNotesByQuery(notes, '周六')), ['text']);
});

test('cities with more notes come first and notes without a city come last', () => {
  const sections = groupNotesByCity([
    note('a', '杭州'),
    note('b', null),
    note('c', '上海'),
    note('d', '上海'),
    note('e', ' 杭州 '),
    note('f', '上海'),
  ]);
  assert.deepEqual(
    sections.map((section) => [section.city, ids(section.notes)]),
    [
      ['上海', ['c', 'd', 'f']],
      ['杭州', ['a', 'e']],
      [null, ['b']],
    ],
  );
});

test('cities with the same count keep the order they first appear in', () => {
  const sections = groupNotesByCity([note('a', '杭州'), note('b', '上海')]);
  assert.deepEqual(sections.map((section) => section.city), ['杭州', '上海']);
});

test('a blank city counts as no city', () => {
  const sections = groupNotesByCity([note('a', '   '), note('b', null)]);
  assert.deepEqual(sections.map((section) => [section.city, ids(section.notes)]), [[null, ['a', 'b']]]);
});
