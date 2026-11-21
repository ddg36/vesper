// A newly selected chat must be present in the rendered deck immediately,
// not only after useEffect runs. Otherwise all existing slots can be hidden
// for a frame (or longer if rendering is blocked by a cold Pi attach).
export function activeDeck(deck: string[], current: string | null, max = 4): string[] {
  if (!current || deck.includes(current)) return deck;
  return [...deck, current].slice(-max);
}
