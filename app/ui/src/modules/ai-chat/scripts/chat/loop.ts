// Visual loop (UI Studio's board → "Build until it matches"): the model writes
// "Round N: match X/100" after each look; the last turn's rounds, for a chip.
const ROUND = /\b(?:round|ronda)\s+(\d+)\s*:\s*(?:match|coincidencia)\s+(\d{1,3})\s*\/\s*100/gi;

export function loopRounds(messages: { role: string; content: unknown }[]): { round: number; match: number }[] {
  const last = messages.map(m => m.role).lastIndexOf('user');
  const text = messages.slice(last + 1).filter(m => m.role === 'assistant').flatMap(m =>
    typeof m.content === 'string' ? [m.content] : Array.isArray(m.content) ? m.content.flatMap((b: any) => (b?.type === 'text' ? [b.text] : [])) : []).join('\n');
  const rounds = new Map<number, number>();
  for (const [, round, match] of text.matchAll(ROUND)) rounds.set(Number(round), Math.min(100, Number(match)));
  return [...rounds].sort((a, b) => a[0] - b[0]).map(([round, match]) => ({ round, match }));
}
