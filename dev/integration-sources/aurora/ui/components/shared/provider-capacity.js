const LIMIT_PATTERNS = [
  /rate\s*limit/i,
  /usage\s*limit/i,
  /quota\s*(?:exceeded|reached|agotada)/i,
  /too\s+many\s+requests/i,
  /messages?\s+too\s+frequent/i,
  /try\s+again\s+(?:in|later)/i,
  /reached\s+(?:your|the)\s+limit/i,
  /l[ií]mite\s+de\s+(?:uso|mensajes|solicitudes)/i,
  /demasiad[oa]s?\s+(?:mensajes|solicitudes)/i,
  /vuelve\s+a\s+intentarlo/i,
];

const CONVERSATION_LIMIT_PATTERNS = [
  /maximum\s+length\s+for\s+this\s+conversation/i,
  /conversation\s+(?:has\s+)?(?:reached|hit)\s+(?:its|the)\s+(?:maximum\s+)?length/i,
  /this\s+conversation\s+is\s+too\s+long/i,
  /start(?:ing)?\s+a\s+new\s+chat[^.]{0,160}(?:continue|keep\s+talking)/i,
  /(?:alcanzaste|se\s+alcanz[oó])\s+el\s+l[ií]mite\s+(?:m[aá]ximo\s+)?de\s+(?:esta\s+)?conversaci[oó]n/i,
  /(?:esta\s+)?conversaci[oó]n\s+(?:es\s+)?demasiado\s+larga/i,
  /inicia(?:r)?\s+(?:una\s+)?nueva\s+conversaci[oó]n[^.]{0,160}(?:continuar|seguir)/i,
];

const CHALLENGE_PATTERNS = [
  /challenge\s+attempts?\s+exceeded/i,
  /verify\s+(?:that\s+)?you(?:'re| are)\s+human/i,
  /security\s+challenge/i,
  /captcha/i,
  // Muros de Cloudflare y afines. Medido en vivo: DeepSeek servía
  // "One more step before you proceed..." y la sesión quedaba colgada para
  // siempre porque nada reconocía la pantalla como un muro — parecía que el
  // proveedor simplemente no contestaba.
  /one\s+more\s+step\s+before\s+you\s+proceed/i,
  /checking\s+(?:if\s+)?your\s+browser/i,
  /just\s+a\s+moment/i,
  /enable\s+javascript\s+and\s+cookies\s+to\s+continue/i,
  /verifying\s+you\s+are\s+human/i,
  /needs\s+to\s+review\s+the\s+security\s+of\s+your\s+connection/i,
  /un\s+paso\s+m[áa]s\s+antes\s+de\s+continuar/i,
  /verifica\s+que\s+eres\s+human[oa]/i,
];

function retryDelayMs(text) {
  const value = String(text || '');
  const match = value.match(/(?:in|dentro de|en)\s+(\d+(?:[.,]\d+)?)\s*(seconds?|secs?|segundos?|minutes?|mins?|minutos?|hours?|hrs?|horas?)/i);
  if (!match) return null;
  const amount = Number(match[1].replace(',', '.'));
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(amount)) return null;
  if (/hour|hr|hora/.test(unit)) return Math.ceil(amount * 60 * 60 * 1000);
  if (/minute|min|minuto/.test(unit)) return Math.ceil(amount * 60 * 1000);
  return Math.ceil(amount * 1000);
}

export function detectProviderConstraint(text, reason, now = Date.now()) {
  const source = `${reason || ''}\n${text || ''}`.trim();
  if (!source) return null;
  const challenge = CHALLENGE_PATTERNS.some(pattern => pattern.test(source));
  const conversationLimit = !challenge && CONVERSATION_LIMIT_PATTERNS.some(pattern => pattern.test(source));
  if (!challenge && !conversationLimit && !LIMIT_PATTERNS.some(pattern => pattern.test(source))) return null;
  const retryAfterMs = retryDelayMs(source);
  return {
    kind: challenge ? 'security_challenge' : conversationLimit ? 'conversation_limit' : 'rate_limit',
    retryAfterMs,
    retryAt: retryAfterMs == null ? null : now + retryAfterMs,
    message: String(text || reason || 'El proveedor limitó temporalmente la sesión.').slice(0, 300),
  };
}

export function sessionCapacity(session, now = Date.now()) {
  const retryAt = Number(session?.cooldownUntil || 0);
  if (retryAt > now) return { available: false, state: 'cooldown', retryAt };
  if (session?.availability === 'unavailable') return { available: false, state: 'unavailable', retryAt: null };
  return { available: true, state: session?.availability || 'ready', retryAt: null };
}
