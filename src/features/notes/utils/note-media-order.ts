/**
 * 笔记编辑页同一组图片/视频拖动换顺序(11.16 测试清单第 20 条)。
 * 一个数组里装着好几组的媒体,只重排这一组:按新顺序填回这一组原来占的位置,别的组原地不动;
 * sortOrder 跟着数组重排,保存时 mergeMedia 再按数组顺序编号。
 */
export function reorderMediaWithinBlock<T extends { clientId: string; sortOrder: number }>(
  items: readonly T[],
  orderedClientIds: readonly string[],
): T[] {
  const byId = new Map(items.map((item) => [item.clientId, item]));
  // 排序面板打开期间可能有条目被删掉或上传失败移除:只认现在还在的。
  const ordered = orderedClientIds.flatMap((id) => byId.get(id) ?? []);
  const moving = new Set(ordered.map((item) => item.clientId));
  let next = 0;
  return items
    .map((item) => (moving.has(item.clientId) ? ordered[next++] : item))
    .map((item, index) => ({ ...item, sortOrder: index }));
}
