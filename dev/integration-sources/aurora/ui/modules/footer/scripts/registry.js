import { signal, activeTab, themeMode, setThemeMode } from '../../../store.js';
import { putJSON } from '../../../components/shared/api.js';
import { ACCIONES_MODULO, ACCIONES_CAPTURA_RAPIDA } from './acciones-modulo.js?v=v2-scratchpad-destination-picker';
import { SplitToggle } from '../../../components/split/split-toggle.js';
import { HardwareMeter } from '../view/hardware-meter.js?v=v3-hw-theme';

async function toggleThemeMode() {
  const next = themeMode.value === 'light' ? 'dark' : 'light';
  setThemeMode(next);
  try { await putJSON('/db/ajustes/themeMode', { valor: next }); } catch {}
}

export const userSwitcherAbierto = signal(false);
export const notifAbierto = signal(false);

const ACCIONES_GLOBAL = [
  { id: 'usuario', icon: 'user', title: 'Cambiar usuario', onClick: () => { userSwitcherAbierto.value = true; } },
  // El trigger de notificaciones vive ahora en el nav-rail (icono aurora
  // boreal arriba de Inicio, ver NavBar en app.js) -- un solo lugar en vez
  // de repetir la misma accion acá con una campanita generica.
  { id: 'theme-mode', icon: 'moon', title: 'Alternar modo de color', active: () => themeMode.value === 'light', onClick: toggleThemeMode },
  { id: 'split-toggle', component: SplitToggle },
  { id: 'hardware-meter', component: HardwareMeter },
  ...ACCIONES_CAPTURA_RAPIDA,
  {
    id: 'reload', icon: 'refresh', title: 'Recargar Aurora (hard reload)',
    onClick: () => {
      const url = new URL(location.href);
      // La navegación interna no reescribe ?tab= en cada cambio. Si la URL
      // quedó apuntando a una vista vieja, el hard reload la tomaría como una
      // ruta explícita y pisaría lo restaurado desde SQLite. Sincronizamos la
      // URL con el estado vivo justo antes de recargar; la persistencia durable
      // sigue perteneciendo a la DB de Aurora.
      if (activeTab.value) url.searchParams.set('tab', activeTab.value);
      url.searchParams.set('_r', Date.now());
      // Los iframes de proveedor viven fuera de la UI (en el shell de la
      // extensión) y un remount normal NO los toca a propósito. Pero un hard
      // reload explícito es un "reiniciá todo": el bridge recarga cada pane a
      // su última URL guardada para que no queden estancados.
      try { window.parent?.postMessage({ type: 'AURORA_LLM_RELOAD_ALL', reason: 'hard_reload' }, '*'); } catch (_) {}
      setTimeout(() => { location.reload(); }, 80);
    },
  },
];

export const footActions = signal({ global: ACCIONES_GLOBAL, module: ACCIONES_MODULO, view: [] });

export function setViewActions(arr) {
  footActions.value = { ...footActions.value, view: Array.isArray(arr) ? arr : [] };
}

export function clearViewActions() {
  footActions.value = { ...footActions.value, view: [] };
}

export function setGlobalActions(arr) {
  footActions.value = { ...footActions.value, global: Array.isArray(arr) ? arr : [] };
}
