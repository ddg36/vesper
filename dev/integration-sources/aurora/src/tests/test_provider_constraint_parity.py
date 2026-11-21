"""El port Python de CONVERSATION_LIMIT_PATTERNS no puede driftear del .js.

Si este test falla: alguien tocó `CONVERSATION_LIMIT_PATTERNS` en
`ui/components/shared/provider-capacity.js` y hay que sincronizar
`CONVERSATION_LIMIT_SOURCES` en `src/pi/provider_constraint.py` a mano.
"""
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from pi.provider_constraint import (  # noqa: E402
    CONVERSATION_LIMIT_SOURCES, RATE_LIMIT_SOURCES, CHALLENGE_SOURCES,
)

_JS = (pathlib.Path(__file__).resolve().parents[2]
       / "ui/components/shared/provider-capacity.js").read_text(encoding="utf-8")


def _js_sources(const_name):
    bloque = re.search(rf"const {const_name}\s*=\s*\[(.*?)\];", _JS, re.S)
    assert bloque, f"no se encontró {const_name} en el .js"
    out = []
    for line in bloque.group(1).splitlines():
        m = re.search(r"/(.*)/i\s*,", line)
        if m:
            out.append(m.group(1))
    return tuple(out)


def test_conversation_limit_sources_match_js():
    assert _js_sources("CONVERSATION_LIMIT_PATTERNS") == CONVERSATION_LIMIT_SOURCES


def test_rate_limit_sources_match_js():
    assert _js_sources("LIMIT_PATTERNS") == RATE_LIMIT_SOURCES


def test_challenge_sources_match_js():
    assert _js_sources("CHALLENGE_PATTERNS") == CHALLENGE_SOURCES


def test_python_sources_compile():
    for src in (*CONVERSATION_LIMIT_SOURCES, *RATE_LIMIT_SOURCES, *CHALLENGE_SOURCES):
        re.compile(src, re.IGNORECASE)


if __name__ == "__main__":
    for _name, _fn in list(globals().items()):
        if _name.startswith("test_"):
            _fn()
            print(f"ok {_name}")
    print("PROVIDER_CONSTRAINT_PARITY_OK")
