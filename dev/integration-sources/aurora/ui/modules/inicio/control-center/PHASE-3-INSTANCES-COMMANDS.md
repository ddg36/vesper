# Aurora Home Control Center — Fase 3

## Objetivo

Dar a Home lifecycle real de instancias y un plano de comandos desacoplado antes de migrar AI Chat y Agent al canvas.

## Implementado

- `InstanceManager` persistente con `create`, `ensure`, `focus`, `background`, `suspend`, `restore`, `duplicate`, `close` y estado por instancia.
- Respeta `multipleInstances` y `maxInstances` definidos por `HomeModule`.
- `homeInstance` de la URL ahora corresponde a una instancia real restaurable, no a un identificador decorativo.
- `ModuleHost` monta por `instance.id`; módulos `keepAlive` conservan su instancia y módulos multi-instancia quedan preparados para estado aislado.
- Context menu ofrece `Nueva instancia` y `Duplicar vista` sólo cuando el módulo lo permite.
- `CommandRegistry` global de Home con búsqueda, aliases, ejecución tipada y comandos asociados a módulos.
- `CommandBus` desacopla navegación y acciones cross-module (`MODULE_OPEN`, `CHAT_CREATE`, `AGENT_START`, etc.).
- Los comandos `> agent`, `> chat`, `> reminder`, etc. de Search ya consumen `CommandRegistry`; Search dejó de conocer el mapa de módulos.
- Comandos core `home.open.*` y `home.new.*` se generan desde `ModuleRegistry`.
- El estado AI-readable de Home expone módulo, instancia activa y lifecycle de instancias.

## Decisiones de arquitectura

- Las instancias se persisten en un store separado del estado visual general de Home. Así pueden sobrevivir reloads y abrirse en tabs independientes sin inflar `HomeStateStore`.
- `InstanceManager` no impone una única instancia global "activa" porque varias tabs de Aurora pueden mostrar instancias distintas simultáneamente.
- El bus no conoce UI ni Preact. Los handlers se montan en el shell y los módulos sólo publican comandos/eventos.
- Ctrl+K global todavía no se reemplaza. En la fase siguiente se conectará el palette existente a `CommandRegistry` para evitar dos listeners competidores.

## Próxima fase

1. Integrar `CommandRegistry` con el Command Palette global existente.
2. Migrar AI Chat al `ModuleHost` usando `instance.id` como identidad de conversación/vista.
3. Mantener chats backgroundables sin render activo innecesario.
4. Migrar Agent después, con regla estricta: una ejecución activa nunca se desmonta.
