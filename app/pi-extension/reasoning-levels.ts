/** The user-facing (Pi) reasoning values that map to real provider API values.
 * Pi accepts compatibility aliases such as "minimal" -> "low"; these should
 * never appear as separate API capabilities in Vesper's model selector.
 *
 * The OpenAI GPT-5.6/GPT-6 sets below are taken from the individual model
 * pages at https://developers.openai.com/api/docs/models/ (Oct 2026).
 * Other providers use Pi's declared model metadata, deduplicated by the
 * *effective* API value rather than by Pi's input label.
 */

export type ReasoningModel = {
  provider?: string;
  id?: string;
  api?: string;
  reasoning?: boolean;
  thinkingLevelMap?: Record<string, string | null>;
};

export const REASONING_LEVEL_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
const OPENAI_REQUIRES_REASONING = ['low', 'medium', 'high', 'xhigh', 'max'];
const OPENAI_OPTIONAL_REASONING = ['off', ...OPENAI_REQUIRES_REASONING];
const OPENAI_DOCUMENTED: Record<string, readonly string[]> = {
  'gpt-5.6-luna': OPENAI_OPTIONAL_REASONING,
  'gpt-5.6-sol': OPENAI_OPTIONAL_REASONING,
  'gpt-5.6-terra': OPENAI_OPTIONAL_REASONING,
  'gpt-6-luna': OPENAI_OPTIONAL_REASONING,
  'gpt-6-sol': OPENAI_OPTIONAL_REASONING,
  'gpt-6-astra': OPENAI_REQUIRES_REASONING,
  'gpt-6.1-sol': OPENAI_REQUIRES_REASONING,
  'gpt-6.1-terra': OPENAI_OPTIONAL_REASONING,
};

/** Pi's getSupportedThinkingLevels is the ceiling: only values Pi itself
 * supports are selectable. For documented OpenAI models, use the documented
 * API subset, not the much broader set Pi normalizes internally.
 * Other providers fall back to Pi's effective level map, skipping duplicates.
 */
export function exposedReasoningLevels(model: ReasoningModel | null | undefined, piLevels: readonly string[]): string[] {
  if (!model?.reasoning) return [];
  const map = model.thinkingLevelMap ?? {};
  const piSupported = new Set(piLevels);
  const knownOpenAI = ['openai', 'openai-codex'].includes(model.provider ?? '')
    ? OPENAI_DOCUMENTED[model.id ?? ''] : undefined;
  if (knownOpenAI) return knownOpenAI.filter(level => piSupported.has(level) && map[level] !== null);

  // Unknown provider or model: we cannot claim knowledge of undocumented
  // capabilities. Honor Pi's registry but de-duplicate aliases mapped to
  // exactly the same outbound effort (e.g. minimal -> low).
  const result: string[] = [];
  const canonical = new Set<string>();
  for (const level of REASONING_LEVEL_ORDER) {
    if (!piSupported.has(level) || map[level] === null) continue;
    const outbound = map[level] ?? (level === 'off' ? 'none' : level);
    if (canonical.has(outbound)) continue;
    // Prefer a Pi level which is the exact API value over an alias, when the
    // registry declares both (e.g. do not show minimal before low).
    if (outbound !== level && piSupported.has(outbound) && map[outbound] !== null) continue;
    canonical.add(outbound);
    result.push(level);
  }
  return result;
}

/** Show a real API value when an older Pi session persisted an alias. This
 * does not modify Pi's saved preferences until the person chooses a value. */
export function visibleReasoningLevel(model: ReasoningModel | null | undefined, piLevels: readonly string[], stored: string | null | undefined): string | null {
  const allowed = exposedReasoningLevels(model, piLevels);
  if (!stored) return null;
  if (allowed.includes(stored)) return stored;
  const openai = ['openai', 'openai-codex'].includes(model?.provider ?? '');
  const mapped = stored === 'minimal' && openai ? 'low' : model?.thinkingLevelMap?.[stored];
  if (!mapped) return null;
  return allowed.find(level => (model?.thinkingLevelMap?.[level] ?? (level === 'off' ? 'none' : level)) === mapped) ?? null;
}
