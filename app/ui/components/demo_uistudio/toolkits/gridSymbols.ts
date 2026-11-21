/** Printable, fixed-cell text symbols and classic ASCII emoticons. */
export const GRID_SYMBOL_GROUPS: { id: string; symbols: string[] }[] = [
  { id: 'basic', symbols: ['•','*','#','+','o','0','×','·','○','●','◉','◎','◌','◦','◯','⊙','⊕','⊗','◐','◑','◒','◓'] },
  { id: 'blocks', symbols: ['█','▓','▒','░','▀','▄','■','□','▪','▫','▣','▤','▥','▦','▧','▨','▩','▰','▱','▲','△','▼','▽','◆','◇','◈','◀','▶'] },
  { id: 'lines', symbols: ['─','│','┌','┐','└','┘','├','┤','┬','┴','┼','━','┃','┏','┓','┗','┛','┣','┫','┳','┻','╋','═','║','╔','╗','╚','╝','╠','╣','╦','╩','╬','╱','╲','╳','┊','┆','┄','┅','╭','╮','╰','╯'] },
  { id: 'arrows', symbols: ['←','→','↑','↓','↖','↗','↘','↙','↔','↕','⇐','⇒','⇑','⇓','⇔','↩','↪','↶','↷','↺','↻','➜','➔','➤','⇢','⇠','⇧','⇩'] },
  { id: 'math', symbols: ['=','≠','≈','≡','≤','≥','±','÷','∞','∑','√','∫','∆','∂','π','∩','∪','∈','∉','⊂','⊃','⊆','⊇','∀','∃','∅','∧','∨','¬','∝','∴','∵','∠','⊥','∥','∼','≅','≪','≫','∇','∏','∮','ℕ','ℤ','ℚ','ℝ','ℂ','°','′','″','µ','Ω'] },
  { id: 'greek', symbols: ['α','β','γ','δ','ε','ζ','η','θ','ι','κ','λ','μ','ν','ξ','ο','ρ','σ','τ','υ','φ','χ','ψ','ω','Γ','Δ','Θ','Λ','Ξ','Π','Σ','Φ','Ψ'] },
  { id: 'science', symbols: ['⚙','⚡','⌁','⏚','⎓','⏦','⏧','⏨','⊞','⊟','⊠','⊡','⌘','⌥','⌫','⌦','⏎','⏏','⌂','⌗','⌑','⌐','⌙','⌀','⌖','⌕','⏣','⏤','⏥'] },
  { id: 'charts', symbols: ['▁','▂','▃','▅','▆','▇','▉','▏','▎','▍','▌','▋','▊','▕','▴','▾','◂','▸','◢','◣','◤','◥'] },
  { id: 'signs', symbols: ['✓','✕','✦','✧','✿','❀','☑','☐','⚠','☢','☮','♻','⚑','⚐','✗','✔','✘','✚','✛','✜','✝','✞','✟','✠','✢','✣','✤','✥','✩','✪','✫','✬','✭','✮','✯','✰'] },
  { id: 'nature', symbols: ['☀','☁','☂','☃','★','☆','♥','♡','♠','♣','♦','♪','♫','☯','☽','☾','☼','☄','☘','☕','♨','⚓','⚘','❄','❅','❆','❈','❉','❊','❋'] },
  { id: 'games', symbols: ['♔','♕','♖','♗','♘','♙','♚','♛','♜','♝','♞','♟','⚀','⚁','⚂','⚃','⚄','⚅','♤','♧','♢','♩','♬','♭','♮','♯'] },
  { id: 'emoticons', symbols: [':)',':(',':D',':P',';)',':O',':|','XD','xD','<3','</3',':]',':[','^_^','T_T','-_-','o_O','O_o','>_<',':3',';P',':-)',':-(',':-D',':-P',';-)',':-O',':-/',':\\',':v','B)','8)',':*',':S','D:','^o^','-.-','._.','>:)','<:)',':|]','(Y)','(N)','</>','o/','\\o/','(^_^)','(>_<)'] },
];

/** Avoid Unicode sequences or graphical emoji in the single-cell grid. */
export function isSingleGridSymbol(symbol: string): boolean {
  return Array.from(symbol).length === 1 && !/[\u{1F000}-\u{1FAFF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{1F3FB}-\u{1F3FF}]/u.test(symbol)
    && !/^[\s\p{Cc}\p{Cf}\p{Mn}\p{Me}]$/u.test(symbol);
}

/** Text-only, single-row stamps; never introduce a grid line break or an emoji. */
export function isGridTextStamp(value: string): boolean {
  const chars = Array.from(value);
  return chars.length > 0 && chars.length <= 12 && chars.every(ch => ch === ' ' || isSingleGridSymbol(ch));
}

/** A glyph must have the same advance as an ordinary grid cell in the active font.
 * Unicode's code-point count alone does not detect font-fallback widths. */
export function fitsGridCell(value: string, cellWidth: number, measure: (text: string) => number): boolean {
  if (!isGridTextStamp(value) || !Number.isFinite(cellWidth) || cellWidth <= 0) return false;
  return Array.from(value).every(ch => Math.abs(measure(ch) - cellWidth) <= 0.2);
}
