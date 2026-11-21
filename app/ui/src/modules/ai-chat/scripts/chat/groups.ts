// The chat list by last use: today, yesterday, the days before in the week, older. Pinned chats are
// kept apart by the list itself; the order inside a group is the one given.
export type Age = 'today' | 'yesterday' | 'week' | 'older';

const DAY = 24 * 60 * 60 * 1000;
export const AGES: readonly Age[] = ['today', 'yesterday', 'week', 'older'];

export function ageOf(updatedAt: number, now = Date.now()): Age {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (updatedAt >= midnight) return 'today';
  if (updatedAt >= midnight - DAY) return 'yesterday';
  return updatedAt >= midnight - 6 * DAY ? 'week' : 'older';
}

/** The groups that have chats, newest group first. */
export function groupByAge<T extends { updated_at: number }>(chats: T[], now = Date.now()): { age: Age; chats: T[] }[] {
  return AGES.map(age => ({ age, chats: chats.filter(c => ageOf(c.updated_at, now) === age) })).filter(g => g.chats.length);
}
