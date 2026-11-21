# Aurora Home Control Center — Fase 4

## Objetivo

Conectar el Command Palette global al plano de comandos de Home y migrar AI Chat al canvas sin duplicar su runtime al cambiar entre módulos internos.

## Implementado

- `home-core-bootstrap.js` hace idempotente el registro de módulos y comandos core; Inicio y Command Palette consumen la misma fuente.
- `home-command-runtime.js` mantiene el contexto de ejecución de Home y encola comandos mientras Inicio se está montando. Esto permite ejecutar un comando de Home desde `Ctrl+K` aunque el usuario esté en otra vista.
- El Command Palette mezcla comandos registrados por módulos con navegación y resultados FTS. Ya no necesita conocer acciones internas de Search/AI Chat.
- `HomeModule.mountPolicy` distingue montajes por instancia de runtimes compartidos.
- AI Chat usa `mountPolicy: shared` + `keepAlive`: dentro de Home existe un único runtime de chat que permanece montado al cambiar Search/Launchpad/etc., evitando WebSockets y listeners duplicados.
- Cada instancia de AI Chat conserva `chatId` en `InstanceManager`. Cambiar de instancia cambia la conversación del runtime compartido sin montar otro AI Chat.
- Una instancia nueva reclama una conversación libre o crea un chat nuevo si la conversación actual ya pertenece a otra instancia.
- El top-level AI Chat persistente queda deshabilitado mientras la tab `inicio` está montada, evitando tener dos `Local` simultáneos si el usuario ya había visitado AI Chat legacy.
- `CHAT_CREATE` ya tiene handler real en el CommandBus.

## Límite deliberado

AI Chat permanece vivo al cambiar de módulo *dentro de Home*. Cambiar a otra tab top-level de Aurora todavía desmonta Inicio completo; el lifecycle de instancias cross-tab se resolverá junto con `openInTab`/tab instances. Agent aún sigue como bridge.

## Próxima fase

1. Toolbar contextual real de AI Chat (modelo/contexto/tools/privacy).
2. Command Palette con comandos aportados dinámicamente por módulos cargados.
3. Migrar Agent con runtime persistente por ejecución activa.
4. Tab lifecycle para que una instancia pueda moverse Home ↔ tab independiente sin reiniciar runtime.
