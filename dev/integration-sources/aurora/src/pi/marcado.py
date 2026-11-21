import asyncio
import logging
import re

from . import config
from .proceso import PiProceso

log = logging.getLogger('aurora.pi.marcado')

_proceso: PiProceso | None = None
_lock = asyncio.Lock()
_MAX_INPUT_CHARS = 24_000

# Densidad objetivo por cada 1000 palabras, según el slider de intensidad
# (ver spec: mínimo 3-8 marcas, medio 30-80, máximo 100-200, nunca >40% del
# texto o se pierde el contraste y deja de servir).
_NIVELES = (
    (0.20, 'entre 3 y 8 marcas por cada 1000 palabras: SÓLO lo nuclear e indiscutible'),
    (0.40, 'entre 10 y 30 marcas por cada 1000 palabras: conceptos centrales'),
    (0.60, 'entre 30 y 80 marcas por cada 1000 palabras: conceptos, términos técnicos, datos y nombres importantes'),
    (0.80, 'entre 80 y 140 marcas por cada 1000 palabras: agrega matices y conectores argumentativos'),
    (1.01, 'entre 140 y 200 marcas por cada 1000 palabras, pero NUNCA más del 40% del texto'),
)

_TIPOS = {
    'cientifico': 'Priorizá conceptos, hipótesis, metodologías, resultados, conclusiones y datos cuantitativos.',
    'argumentativo': 'Priorizá tesis, premisas, conclusiones, contraargumentos y conectores lógicos.',
    'narrativo': 'Priorizá personajes, lugares, eventos clave y giros argumentales.',
    'legal': 'Priorizá términos legales, plazos, obligaciones, derechos, partes y artículos citados.',
    'general': 'Usá criterios estándar, sin sesgo por tipo de documento.',
}


def _nivel_densidad(intensidad: float) -> str:
    for tope, descripcion in _NIVELES:
        if intensidad < tope:
            return descripcion
    return _NIVELES[-1][1]


def _instrucciones(intensidad: float, tipo: str, prompt_custom: str) -> str:
    if prompt_custom.strip():
        return prompt_custom.strip()
    return '\n'.join([
        'Sos la capa de resaltado semántico de Aurora. Recibís el texto de UNA página de PDF.',
        '',
        'Devolvé EXACTAMENTE el mismo texto, carácter por carácter, sin resumir, sin reescribir,',
        'sin traducir, sin corregir, sin agregar ni quitar una sola palabra. Lo ÚNICO que podés',
        'hacer es envolver entre dobles asteriscos (**así**) las frases con peso semántico real.',
        '',
        f'Densidad de marcado: {_nivel_densidad(intensidad)}.',
        f'Tipo de documento: {_TIPOS.get(tipo, _TIPOS["general"])}',
        '',
        'Reglas:',
        '- Cada marca es CORTA: de 1 a 4 palabras. Nunca marques una oración entera',
        '  ni una cláusula larga: si casi todo queda en negrita, no se distingue nada',
        '  y el resaltado deja de servir.',
        '- Nunca superes el 40% del texto marcado, ni siquiera en densidad máxima.',
        '- Nunca marques artículos, preposiciones ni conectores aislados ("de", "la", "y").',
        '- Si la misma idea clave reaparece, marcala de forma consistente.',
        '- No marques dentro de fórmulas ni números sueltos sin contexto.',
        '- No expliques nada, no agregues encabezados ni comentarios: devolvé sólo el texto marcado.',
        '',
        'Ejemplo correcto:',
        '  La **neuroplasticidad** permite que el cerebro forme **nuevas conexiones** '
        'durante el **sueño REM**.',
        'Ejemplo INCORRECTO (marca demasiado largo, sin contraste):',
        '  **La neuroplasticidad permite que el cerebro forme nuevas conexiones durante '
        'el sueño REM**.',
    ])


class _Colector:
    def __init__(self):
        self.partes: list[str] = []
        self.error: str | None = None
        self.fin = asyncio.Event()

    async def on_event(self, evt: dict):
        tipo = evt.get('type')
        if tipo == 'message_update':
            delta = evt.get('assistantMessageEvent') or {}
            if delta.get('type') == 'text_delta':
                self.partes.append(str(delta.get('delta') or ''))
        elif tipo == 'message_end':
            msg = evt.get('message') or {}
            if msg.get('role') == 'assistant' and msg.get('stopReason') == 'error':
                self.error = str(msg.get('errorMessage') or 'Pi no pudo marcar la página')
        elif tipo == 'tool_execution_start':
            self.error = 'Pi intentó usar una tool durante el marcado'
        elif tipo == 'agent_end' and not evt.get('willRetry'):
            self.fin.set()


def _get_proceso() -> PiProceso:
    global _proceso
    if _proceso is None:
        _proceso = PiProceso(cwd=config.CWD)
    return _proceso


def _normalizar(texto: str) -> str:
    """Para comparar entrada y salida ignorando asteriscos y espaciado."""
    return re.sub(r'\s+', ' ', str(texto or '').replace('**', '')).strip()


def _limpiar_respuesta(texto: str) -> str:
    """Pi a veces envuelve en un bloque de código aunque se le pida que no."""
    limpio = str(texto or '').strip()
    if limpio.startswith('```'):
        limpio = re.sub(r'^```[a-zA-Z]*\n?', '', limpio)
        limpio = re.sub(r'\n?```$', '', limpio).strip()
    return limpio


async def _marcar_con_local(instrucciones: str, original: str, timeout_s: float) -> str:
    """Modelo local (llama.cpp/LM Studio/Ollama). Es la vía preferida: el
    documento no sale de la máquina, que es justo lo que pide la sección de
    privacidad. Si no hay ninguno online, choose_provider falla y se cae a Pi."""
    from llm.providers import complete_chat
    return await complete_chat(
        None,
        {
            'messages': [
                {'role': 'system', 'content': instrucciones},
                {'role': 'user', 'content': original},
            ],
            'temperature': 0,
            # Marcar texto no requiere razonar: con el thinking activo, un
            # modelo de razonamiento quema minutos (medido: 143s vs 1.3s) y
            # encima suele agotar los tokens pensando, sin llegar a responder.
            # Los modelos que no soportan esta clave la ignoran.
            'chat_template_kwargs': {'enable_thinking': False},
        },
        int(timeout_s),
    )


async def marcar_pagina(
    texto: str,
    intensidad: float = 0.5,
    tipo: str = 'general',
    prompt_custom: str = '',
    motor: str = 'auto',
    timeout_s: float = 180,
) -> dict:
    original = str(texto or '')
    if not original.strip():
        return {'ok': False, 'error': 'La página no tiene texto para marcar'}
    if len(original) > _MAX_INPUT_CHARS:
        return {'ok': False, 'error': f'La página excede {_MAX_INPUT_CHARS} caracteres'}

    instrucciones_previas = _instrucciones(float(intensidad), str(tipo), str(prompt_custom))
    usado = ''
    if motor in ('auto', 'local'):
        try:
            marcado_local = await _marcar_con_local(instrucciones_previas, original, timeout_s)
            usado = 'local'
            return _verificar(marcado_local, original, usado)
        except Exception as exc:  # noqa: BLE001
            if motor == 'local':
                return {'ok': False, 'error': f'Sin modelo local disponible: {exc}'}
            log.info('sin modelo local para marcar, se intenta con Pi: %s', exc)

    async with _lock:
        proceso = _get_proceso()
        await proceso.ensure()
        await proceso.pedir({'type': 'new_session'})
        colector = _Colector()
        proceso.on_event = colector.on_event
        prompt = f'{instrucciones_previas}\n\n<AURORA_PAGINA>\n{original}\n</AURORA_PAGINA>'
        try:
            respuesta = await proceso.pedir({'type': 'prompt', 'message': prompt})
            if not respuesta.get('success'):
                return {'ok': False, 'error': respuesta.get('error') or 'Pi rechazó el marcado'}
            await asyncio.wait_for(colector.fin.wait(), timeout=timeout_s)
        except asyncio.TimeoutError:
            return {'ok': False, 'error': f'Pi no respondió en {timeout_s:.0f}s'}
        finally:
            proceso.on_event = None

    if colector.error:
        return {'ok': False, 'error': colector.error}
    return _verificar(''.join(colector.partes), original, 'pi')


def _verificar(marcado_bruto: str, original: str, motor: str) -> dict:
    """REGLA 1 de la spec: el texto original queda intacto, lo único que cambia
    son los ** agregados. Si el modelo resumió/reescribió (la falla típica de
    esta tarea), se descarta el marcado en vez de mostrar un texto alterado
    como si fuera el documento."""
    marcado = _limpiar_respuesta(marcado_bruto)
    if _normalizar(marcado) != _normalizar(original):
        log.warning('el motor %s alteró el texto al marcar; se descarta', motor)
        return {
            'ok': False,
            'motor': motor,
            'error': 'El modelo alteró el texto en vez de sólo marcarlo; se conservó el original',
            'texto': original,
        }
    return {'ok': True, 'motor': motor, 'texto': marcado}
