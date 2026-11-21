# Home Control Center · Fase 6 — Agent canvas

## Objetivo

Mover Agent desde el bridge temporal a un módulo real de Home sin duplicar el runtime Pi ni desmontar una ejecución al navegar entre módulos internos.

## Implementado

- `modules/agent-module.js` aloja Agent dentro de `ModuleHost` por `instance.id`.
- Cada instancia conserva objetivo, categoría, fase, resultado, resumen de actividad, sesión Pi y artifacts.
- Categorías iniciales: Código, Web, Research y Files. Cambian las instrucciones del agente y hacen visible la frontera de privacidad.
- Flujo visual: `Objective → Planning → Execution → Verification → Result`.
- El detalle de actividad/tools/artifacts queda colapsado por defecto; Home no se convierte en una consola.
- Agent usa el runtime Pi existente mediante `sendToAIChat`; no se crea un segundo WebSocket ni un backend de agente paralelo.
- Cada instancia crea una sesión/chat Pi dedicada y restaura inmediatamente el chat seleccionado de AI Chat, evitando robar su conversación visible.
- Los eventos nativos Pi se reconcilian con `pi-turn-reducer.js`, reutilizando el guard que evita duplicación RPC/snapshot.
- Confirmaciones de riesgo se presentan inline y se resuelven mediante el callback oficial `confirmTool`; no hay auto-aprobación.
- `runtimeActive` mantiene el módulo montado al cambiar Search/Chat/etc. dentro de Home.
- Sólo se permite una ejecución Pi activa a la vez, coherente con el lock actual del bridge.
- Tras un reload, un `runtimeActive` persistido se marca `interrupted` en lugar de fingir una conexión viva que ya no puede reanexarse.

## Fuera de esta fase

- Reanexar un stream Pi después de reload/top-level tab switch requiere lifecycle cross-tab y queda para la fase de tab instances.
- Badges globales de `requiresAttention` se conectarán cuando el shell implemente indicadores de módulo.
