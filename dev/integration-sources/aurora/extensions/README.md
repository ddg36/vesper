# Extensiones de Aurora

## Aurora Hub

`aihub/` es la extensión Chromium principal. Aloja el side panel, conecta la
interfaz local con APIs del navegador y mantiene los relays de proveedores
Cloud. Se carga sin empaquetar desde `brave://extensions` o
`chrome://extensions`.

## De Aurora MCP a Vesper MCP (pendiente)

El puente Python con la extensión sigue siendo el banco de pruebas durante el
desarrollo Rust de Vesper. **No se ha migrado todavía**. Los fallos y
requisitos pendientes de conectividad CDP/WebSocket, pestañas, imágenes,
aprobaciones y pruebas están registrados en
[`aihub/MCP_VESPER_MIGRATION.md`](aihub/MCP_VESPER_MIGRATION.md).

## Suno Fix

`suno-fix/` es una extensión Chromium independiente y experimental. Captura el
bus de audio completo de `suno.com` mediante `tabCapture`, lo procesa en un
documento offscreen con Web Audio y devuelve la señal procesada a la salida.

El icono de la extensión incluye un menú contextual `🔄 Recargar Suno Fix`
para iterar sobre el código sin tener que abrir manualmente la ficha de la
extensión durante cada cambio.

La carpeta `pi/` contiene el contrato TypeScript de herramientas para la AI
local; no es una extensión Chromium independiente.

`registry.json` enumera únicamente el código presente en esta distribución.
