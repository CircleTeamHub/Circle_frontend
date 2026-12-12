/**
 * 笔记搜索(群笔记页、已下架页共用)与群笔记页按城市分组(11.16 测试清单第 32、37 条)。
 */

interface SearchableNote {
  title: string;
  city?: string | null;
  locationLabel?: string | null;
  contentPreview?: string | null;
}

export interface CitySection<T> {
  /** 列表 key;没有城市的那组用固定 key。 */
  key: string;
  /** null = 没填城市。 */
  city: string | null;
  notes: T[];
}

const NO_CITY_KEY = '__no_city__';

function cityOf(note: SearchableNote): string | null {
  const city = note.city?.trim();
  return city ? city : null;
}

/** 按标题、城市、地址、正文摘要搜,不分大小写;空搜索词原样返回。 */
export function filterNotesByQuery<T extends SearchableNote>(notes: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...notes];
  return notes.filter((note) =>
    [note.title, note.city, note.locationLabel, note.contentPreview].some((text) =>
      text?.toLowerCase().includes(q),
    ),
  );
}

/**
 * 笔记多的城市排前面,一样多按第一次出现的先后;没填城市的放最后。组内保持原顺序。
 */
export function groupNotesByCity<T extends SearchableNote>(notes: readonly T[]): CitySection<T>[] {
  const byCity = new Map<string, CitySection<T>>();
  for (const note of notes) {
    const city = cityOf(note);
    const key = city ?? NO_CITY_KEY;
    const section = byCity.get(key);
    if (section) section.notes.push(note);
    else byCity.set(key, { key, city, notes: [note] });
  }
  const sections = [...byCity.values()];
  const firstSeen = new Map(sections.map((section, index) => [section.key, index]));
  return sections.sort((a, b) => {
    if (a.city === null) return 1;
    if (b.city === null) return -1;
    return b.notes.length - a.notes.length || firstSeen.get(a.key)! - firstSeen.get(b.key)!;
  });
}
