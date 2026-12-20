export const metrics = {
  page_views: 'Lượt xem trang',
  kanji_opens: 'Mở Kanji trong lưới',
  searches: 'Lượt tìm kiếm',
  search_misses: 'Không có kết quả',
};
export type Metric = keyof typeof metrics;
export type Day = { day: string } & Record<Metric, number>;
export interface Report {
  daily: Day[];
  pages: [string, number][];
  sources: [string, number][];
  sampleSize: number;
  topKanji: { kanji_char: string; opens: number }[];
  topMisses: { query: string; misses: number }[];
}

export function calendar(daily: Day[], days: number, now = Date.now()): Day[] {
  const rows = new Map(daily.map(row => [row.day, row]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(now - (days - 1 - i) * 86400000).toISOString().slice(0, 10);
    return rows.get(day) ?? { day, page_views: 0, kanji_opens: 0, searches: 0, search_misses: 0 };
  });
}

export function previewReport(): Report {
  return {
    daily: calendar([], 30).map(({ day }, i) => ({
      day, page_views: 42 + ((i * 19) % 75), kanji_opens: 110 + ((i * 31) % 140),
      searches: 54 + ((i * 17) % 60), search_misses: 3 + ((i * 7) % 9),
    })),
    sampleSize: 1000,
    pages: [['/', 620], ['/kanji/日', 245], ['/jlpt/n5', 135]],
    sources: [['google.com', 485], ['Nội bộ', 382], ['Trực tiếp / không rõ', 133]],
    topKanji: [{ kanji_char: '日', opens: 192 }, { kanji_char: '水', opens: 146 }],
    topMisses: [{ query: 'sushi', misses: 14 }, { query: 'lập trình', misses: 9 }],
  };
}
