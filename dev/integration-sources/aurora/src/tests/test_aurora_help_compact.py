"""Regresión estática: aurora_help general debe mantenerse compacto.

No depende de ejecutar Vigilia ni de arrancar Pi: verifica el código fuente
que genera la salida, porque la verbosidad suele volver al editar sin aviso.
"""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
ROUTER = ROOT / 'src' / 'vigilia' / 'router.py'

source = ROUTER.read_text(encoding='utf-8')

assert "Tools:" in source
assert "PI: {', '.join(pi_ordenados)}" in source
assert 'Pi skills: pi-skill' in source
assert "Web: {', '.join(web_names)}" in source
assert "Aurora: {', '.join(aurora_names)}" in source
assert 'Para args exactos: aurora_help tool=NOMBRE.' in source

assert 'core agentic toolkit' not in source
assert 'Web research' not in source
assert 'sidepanel/browser-specific utilities' not in source

print('AURORA_HELP_COMPACT_OK')
