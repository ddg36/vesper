# Aurora Home Control Center — Fase 0 / Auditoría

## Base auditada

Copia de Aurora v2.4. El runtime CDP/Vigilia no se modifica en esta fase.

## Hallazgos principales

1. `ui/app.js` ya tiene lazy loading de módulos de primer nivel mediante `MODULE_LOADERS` y cache de imports. Es reutilizable.
2. `aiChat` y `llmcloud` ya tienen un mecanismo `PersistentModuleView` que conserva instancias montadas. Es un antecedente útil para políticas `keepAlive`.
3. Home actual vive en `ui/modules/inicio/view/inicio.js` y mezcla en un solo componente: Search, shortcuts, Reminders, Launchpad, browser tabs/bookmarks, health, stats y acciones de Aurora.
4. Home ya contiene un prototipo incompleto de `HOME_MODES` (`search`, `reminders`, `launchpad`, `chat`, `agent`). El estado `mode` se persiste, pero no controla el canvas renderizado.
5. Existen funciones para middle-click y context menu (`handleModeAux`, `openModeMenu`) que no están conectadas al render final.
6. `openHomeModeInTab()` envía `HOME_OPEN_AURORA_MODE`, pero la extensión no implementa actualmente ese mensaje. Es una ruta incompleta.
7. El backend de Home sí es reutilizable: `/home`, shortcuts, reminders y launchers ya existen en `src/home/router.py`.
8. El bridge de navegador también es reutilizable: snapshot de tabs/bookmarks/topSites, abrir URL, enfocar/cerrar tab y restaurar sesión ya existen en background.
9. El estado de Home está fragmentado entre `useState`, localStorage y datos remotos. Cambiar fuera de `inicio` desmonta el módulo y pierde estado efímero como búsqueda/formularios.
10. `inicio.css` mantiene el lenguaje visual actual pero todavía contiene patrones del dashboard denso. La migración debe reemplazar layout, no apilar más tarjetas.

## Reutilizar

- `ui/app.js`: lazy import/cache y ErrorBoundary.
- backend `src/home/router.py`.
- `home-data.js` como capa de datos temporal, separándola por módulo después.
- bridge de tabs/bookmarks del background.
- AI Chat existente como implementación a montar, no reescribir inicialmente.
- footer/nav global existentes mientras se construye HomeShell.

## Retirar gradualmente de `Inicio`

- render monolítico de cards;
- estado `HOME_MODES` local;
- middle/context handlers incompletos;
- system stats permanentes en el canvas principal;
- lógica de cada herramienta dentro de `inicio.js`.

## Arquitectura acordada

`HomeShell -> ModuleRegistry -> ModuleHost -> HomeModule`

Servicios compartidos posteriores:

- HomeStateStore
- InstanceManager
- CommandRegistry
- ContextMenuRegistry
- ShortcutManager
- CommandBus
- PersistenceLayer

## Primer corte técnico

Fase 1 comienza sin cambiar UI visible:

- `module-registry.js`: contrato y registro de módulos.
- `home-state-store.js`: persistencia versionada del estado de Home.
- `core-modules.js`: metadata/capabilities de los cinco módulos core.

La siguiente fase conectará un `HomeShell` mínimo y migrará Search como primer módulo real.
