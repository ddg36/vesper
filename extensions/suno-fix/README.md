# Suno Fix v0.1

Extensión MV3 experimental que aplica corrección DSP en tiempo real al reproductor de `suno.com`.

## DSP actual

- Pre-gain: -1.5 dB
- Low shelf: +3.0 dB @ 110 Hz
- Body: +1.6 dB @ 280 Hz, Q 0.7
- High shelf: +3.8 dB @ 7 kHz
- Limiter de seguridad cerca de -0.7 dB
- Bypass A/B dry/wet real

En la prueba realizada sobre audio real de Suno, el preset produjo aproximadamente:

- Sub: +1.77 dB
- Bass: +1.23 dB
- Body: +0.38 dB
- Clarity: +1.59 dB
- Air: +2.32 dB

sin clipping en el fragmento medido.

## Cargar en Chrome / Brave

1. Abrir `chrome://extensions`.
2. Activar `Developer mode`.
3. Pulsar `Load unpacked`.
4. Seleccionar esta carpeta `suno-fix`.
5. Abrir o recargar `https://suno.com`.
6. Reproducir una canción. El panel `Suno Fix` aparecerá abajo a la derecha.

## Controles

- `ON/OFF`: activa o desactiva el DSP.
- `A/B`: alterna entre audio original y procesado mediante rutas dry/wet separadas.
- `Bass`: low shelf.
- `Body`: banda ancha en low-mids.
- `Treble`: high shelf.
- `Reset`: vuelve al preset experimental inicial.

## Estado

Esto es una V0 experimental. El siguiente paso es medir varias canciones de Suno v6 para construir un perfil adaptativo en lugar de usar un preset fijo.
