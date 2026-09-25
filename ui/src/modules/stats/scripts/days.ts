// Pure: the chart's days (no UI, testable in Node).
export type PerDay = { day: string; runs: number; input: number; output: number; cost: number }[];

/** Every day of the range, the empty ones too (a gap is a day without runs, not a missing bar). */
export function fillDays(perDay: PerDay, days: number, today = new Date()) {
  const byDay = new Map(perDay.map(d => [d.day, d]));
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - i));
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const row = byDay.get(day);
    return { day, tokens: row ? row.input + row.output : 0, runs: row?.runs ?? 0 };
  });
}
