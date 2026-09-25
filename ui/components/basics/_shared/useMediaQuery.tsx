import { useEffect, useState } from 'preact/hooks';

// Whether a media query matches now, following it as the window changes
// (a phone turned sideways, a window dragged narrower).
export function useMediaQuery(query: string): boolean {
  const read = () => { try { return matchMedia(query).matches; } catch { return false; } };
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    let list: MediaQueryList;
    try { list = matchMedia(query); } catch { return undefined; }
    const follow = () => setMatches(list.matches);
    follow();
    list.addEventListener('change', follow);
    return () => list.removeEventListener('change', follow);
  }, [query]);
  return matches;
}
