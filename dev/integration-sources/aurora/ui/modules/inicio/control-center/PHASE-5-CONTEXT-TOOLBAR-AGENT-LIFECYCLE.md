# Aurora Home Control Center — Fase 5

## Alcance

Esta fase mueve controles reales de AI Chat al toolbar contextual de Home y prepara el lifecycle dinámico de Agent sin duplicar todavía su backend/UI completa.

## AI Chat

- Home dispone de un `HomeContextToolbar` genérico basado en descriptors; Home no conoce controles específicos de Chat.
- AI Chat publica su toolbar sólo cuando su instancia está activa.
- En Home, la barra interna duplicada de AI Chat se oculta y se reutilizan sus mismos setters/acciones reales.
- Controles conectados: origen Local/Cloud, selector de modelo local, Context, Tools, Files, Memory, privacidad y nueva conversación.
- Cambiar de módulo no desmonta el runtime compartido de AI Chat ni crea otro WebSocket.
- El toolbar se limpia al abandonar AI Chat para impedir acciones sobre un módulo en background.

## Agent lifecycle

`HomeModule` ahora acepta `keepAliveWhen(instance, services)`. Agent declara que una instancia debe permanecer montada cuando `instance.state.runtimeActive === true`.

El bridge actual de Agent sincroniza `agenteEstado` con el estado de la instancia (`runtimeActive`/`runtimeState`). Esto prepara la migración del UI de Agent al canvas sin permitir que una ejecución activa sea desmontada por navegación interna.

La UI completa de Agent sigue siendo deliberadamente bridge en esta fase. La siguiente fase puede migrarla sobre esta política ya probada.
