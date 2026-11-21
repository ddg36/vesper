"""Detección de restricciones de un LLM web (límite de conversación, rate-limit,
challenge/captcha). Port de los patrones de
`ui/components/shared/provider-capacity.js`.

- `conversation_limit` -> el shim abre un thread web nuevo con cápsula.
- `rate_limit` / `security_challenge` -> el shim NO reintenta; devuelve el error
  a Pi para que lo surface y no entre en bucle.

La paridad JS↔Python la vigila `src/tests/test_provider_constraint_parity.py`.
Si el `.js` cambia, ese test falla y hay que sincronizar a mano.
"""
import re

# Fuentes verbatim de los patrones del .js (sin las barras ni el flag `i`).
CONVERSATION_LIMIT_SOURCES = (
    r"maximum\s+length\s+for\s+this\s+conversation",
    r"conversation\s+(?:has\s+)?(?:reached|hit)\s+(?:its|the)\s+(?:maximum\s+)?length",
    r"this\s+conversation\s+is\s+too\s+long",
    r"start(?:ing)?\s+a\s+new\s+chat[^.]{0,160}(?:continue|keep\s+talking)",
    r"(?:alcanzaste|se\s+alcanz[oó])\s+el\s+l[ií]mite\s+(?:m[aá]ximo\s+)?de\s+(?:esta\s+)?conversaci[oó]n",
    r"(?:esta\s+)?conversaci[oó]n\s+(?:es\s+)?demasiado\s+larga",
    r"inicia(?:r)?\s+(?:una\s+)?nueva\s+conversaci[oó]n[^.]{0,160}(?:continuar|seguir)",
)

# LIMIT_PATTERNS del .js (rate-limit / cuota).
RATE_LIMIT_SOURCES = (
    r"rate\s*limit",
    r"usage\s*limit",
    r"quota\s*(?:exceeded|reached|agotada)",
    r"too\s+many\s+requests",
    r"messages?\s+too\s+frequent",
    r"try\s+again\s+(?:in|later)",
    r"reached\s+(?:your|the)\s+limit",
    r"l[ií]mite\s+de\s+(?:uso|mensajes|solicitudes)",
    r"demasiad[oa]s?\s+(?:mensajes|solicitudes)",
    r"vuelve\s+a\s+intentarlo",
)

# CHALLENGE_PATTERNS del .js (captcha / muro Cloudflare).
CHALLENGE_SOURCES = (
    r"challenge\s+attempts?\s+exceeded",
    r"verify\s+(?:that\s+)?you(?:'re| are)\s+human",
    r"security\s+challenge",
    r"captcha",
    r"one\s+more\s+step\s+before\s+you\s+proceed",
    r"checking\s+(?:if\s+)?your\s+browser",
    r"just\s+a\s+moment",
    r"enable\s+javascript\s+and\s+cookies\s+to\s+continue",
    r"verifying\s+you\s+are\s+human",
    r"needs\s+to\s+review\s+the\s+security\s+of\s+your\s+connection",
    r"un\s+paso\s+m[áa]s\s+antes\s+de\s+continuar",
    r"verifica\s+que\s+eres\s+human[oa]",
)

_CONVERSATION_LIMIT_RE = [re.compile(s, re.IGNORECASE) for s in CONVERSATION_LIMIT_SOURCES]
_RATE_LIMIT_RE = [re.compile(s, re.IGNORECASE) for s in RATE_LIMIT_SOURCES]
_CHALLENGE_RE = [re.compile(s, re.IGNORECASE) for s in CHALLENGE_SOURCES]


def detecta_limite_conversacion(text) -> bool:
    source = str(text or "")
    if not source.strip():
        return False
    return any(rx.search(source) for rx in _CONVERSATION_LIMIT_RE)


def clasifica_restriccion(text) -> str | None:
    """'conversation_limit' | 'rate_limit' | 'security_challenge' | None.
    El challenge tiene prioridad (igual que `detectProviderConstraint` en el .js)."""
    source = str(text or "")
    if not source.strip():
        return None
    if any(rx.search(source) for rx in _CHALLENGE_RE):
        return "security_challenge"
    if any(rx.search(source) for rx in _CONVERSATION_LIMIT_RE):
        return "conversation_limit"
    if any(rx.search(source) for rx in _RATE_LIMIT_RE):
        return "rate_limit"
    return None


if __name__ == "__main__":
    def test_ingles():
        assert detecta_limite_conversacion("You've reached the maximum length for this conversation.")
        assert detecta_limite_conversacion("This conversation is too long. Start a new one.")
        assert detecta_limite_conversacion(
            "Starting a new chat lets you continue where you left off — keep talking there.")

    def test_espanol():
        assert detecta_limite_conversacion("Se alcanzó el límite máximo de esta conversación.")
        assert detecta_limite_conversacion("Esta conversación es demasiado larga.")
        assert detecta_limite_conversacion(
            "Inicia una nueva conversación para poder continuar con el trabajo.")

    def test_negativos():
        assert not detecta_limite_conversacion("")
        assert not detecta_limite_conversacion("respuesta normal del modelo")
        assert not detecta_limite_conversacion("rate limit exceeded, try again later")

    def test_clasifica():
        assert clasifica_restriccion("Se alcanzó el límite máximo de esta conversación.") == "conversation_limit"
        assert clasifica_restriccion("rate limit exceeded") == "rate_limit"
        assert clasifica_restriccion("Please verify you are human") == "security_challenge"
        assert clasifica_restriccion("one more step before you proceed") == "security_challenge"
        assert clasifica_restriccion("respuesta normal") is None
        # challenge gana sobre conversation_limit
        assert clasifica_restriccion(
            "this conversation is too long — security challenge") == "security_challenge"

    for _name, _fn in list(globals().items()):
        if _name.startswith("test_"):
            _fn()
            print(f"ok {_name}")
    print("PROVIDER_CONSTRAINT_OK")
