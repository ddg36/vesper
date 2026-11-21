// Phone navigation uses the existing desktop tab IDs, without changing their saved order.
export const MOBILE_MAIN_TABS = ['ai-chat', 'scratchpad', 'productivity', 'settings'] as const;

export function mobileMoreTabs(tabs: readonly string[]): string[] {
  const main = new Set<string>(MOBILE_MAIN_TABS);
  return tabs.filter(tab => !main.has(tab));
}
