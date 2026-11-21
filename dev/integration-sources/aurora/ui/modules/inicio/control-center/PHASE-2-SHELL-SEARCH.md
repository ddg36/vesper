# Aurora Home Control Center — Fase 2

## Objetivo

Convertir `Inicio` de dashboard monolítico a orquestador de módulos, sin tocar el runtime CDP/Vigilia.

## Implementado

- `HomeShell`: contexto global, navegación interna, toolbar contextual y canvas.
- `ModuleHost`: lazy load, cache de componentes, keepAlive y aislamiento de crash por módulo.
- Navegación desde `ModuleRegistry`; `Inicio` ya no mantiene una lista hardcodeada de modos.
- Estado activo y estado de Search gestionados por `HomeStateStore`.
- Search migrado a módulo real con búsqueda web/URL, comandos `>`, accesos rápidos y recursos recientes.
- Reminders y Launchpad separados del antiguo componente monolítico para conservar funcionalidad durante la migración.
- AI Chat y Agent usan un puente temporal a sus vistas actuales; no se duplica su lógica.
- Middle-click, Ctrl/Cmd+click, menú contextual y Alt+1..5 soportados desde el shell.
- `HOME_OPEN_AURORA_MODE` retirado: las vistas independientes usan URL/instancia propia y no dependen de un mensaje de background inexistente.
- CSS del nuevo Home sin `backdrop-filter`, partículas ni animaciones infinitas; soporta `prefers-reduced-motion`.

## Límites deliberados de esta fase

- AI Chat todavía no se monta dentro del canvas de Home.
- Agent todavía no se monta dentro del canvas de Home.
- No existe aún `InstanceManager` formal; Ctrl/middle-click ya transportan `homeInstance` para preparar esa fase.
- El menú contextual es básico y todavía no consume un `ContextMenuRegistry`.
- El toolbar contextual todavía lo genera HomeShell a partir de metadata; posteriormente lo aportará cada módulo.
- Drag/reorder y personalización de módulos quedan para fases posteriores.

## Próxima fase recomendada

1. `InstanceManager` + lifecycle create/focus/background/close.
2. `CommandRegistry` y `CommandBus`.
3. Montar AI Chat dentro de Home preservando una instancia activa.
4. Después migrar Agent con política `never unmount while active`.
