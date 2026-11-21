import { Item, ItemMedia, ItemContent, ItemTitle, ItemDescription } from '/ui/components/basics/item/Item.js';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.js';
const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;
import { THEMES, BACKGROUNDS, BACKGROUND_SERIES, HUDS } from '../../../components/themes/index.js?v=v11-precious-no-sheen';
import { theme, themeMode, background, hud, guardarTema, guardarThemeMode, guardarBackground, guardarHud, aplicarAnimacionFondos, guardarAnimacionFondos } from '../scripts/tema.js';
import { llms, cargarLLMs, crearLLM, borrarLLM } from '../scripts/llms.js';
import { crearSnapshotAjustes, descargarJSON, leerJSONArchivo } from '../scripts/export.js';
import { mostrarTemporal } from '../../../components/shared/flash.js';
import { getJSON, postJSON, putJSON, BASE, hdrs } from '../../../components/shared/api.js';
import { iniciarTemaAuto, detenerTemaAuto, temaPorHora } from '../../../components/themes/tema-hora.js';
import { setTheme } from '../../../store.js';
import { Button, Chip, Panel, PanelBody, Input, Icon, List, ListItem, AuroraRange } from '../../../components/index.js?v=v10-settings-grid-2';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { ConfirmDialog } from '../../../components/shared/confirm-dialog.js';
import {
  assistantIdentity, avatarFileToDataUrl, loadAssistantIdentity, saveAssistantIdentity,
  DEFAULT_ASSISTANT_IDENTITY,
} from '../../../components/ai-chat/assistant-identity.js?v=v1-user-identity';
import { AvatarFigure } from '../../../components/ai-chat/avatar-presence.js?v=v4-custom-identity';
import { createAssistantAvatarManifest } from '../../../components/ai-chat/avatar-manifest.js?v=v4-custom-identity';
import { commandFeatures, loadCommandFeatures, setCommandFeature, EXTENSION_BROADCAST_FLAGS } from '../scripts/features.js';
import { bgRequest, leerTokensAurora } from '../../../components/shared/ext-bridge.js';

// Add-ons de aihub. Los VITALES (relay de proveedores, Vigilia, circuito,
// heartbeat) no se listan: sin ellos los iframes y las tabs no funcionan.
const AIHUB_ADDONS = [
  // Moderados: apagan una herramienta, no rompen la conexión.
  { key: 'addonSteering', tier: 'moderado', icon: 'sliders', title: 'Botones de control', detail: 'La columna » ↻ ⚡ 📎 ⏱ en la esquina de la tab (autocontinuar, reprocesar, prompt rápido, adjuntar mensaje, retardo de entrega por-tab).' },
  { key: 'ramAligerador', tier: 'moderado', icon: 'zap', title: 'Aligerador de RAM', detail: 'En tabs de LLM: saca del render los turnos viejos (content-visibility). No toca el texto ni el composer.' },
  { key: 'addonProgreso', tier: 'moderado', icon: 'activity', title: 'Indicador de turno', detail: 'La píldora arriba y al centro (ícono Aurora + fase + tiempo + Stop) mientras Aurora captura el turno o corre una tool.' },
  // Especiales: opcionales con configuración propia.
  { key: 'boldGreen', tier: 'especial', config: 'bold', icon: 'type', title: 'Bold Green', detail: 'Colorea las negritas de las respuestas de todas las AIs. Verde por defecto, o el color de Aurora, o uno propio.' },
  // Opcionales: cosméticos o para sitios puntuales.
  { key: 'addonYtCaptures', tier: 'opcional', icon: 'youtube', title: 'Captura YouTube', detail: 'Extrae título, canal, fecha y datos del video abierto.' },
  { key: 'addonYtNoAmbient', tier: 'opcional', icon: 'moon', title: 'YouTube sin ambient', detail: 'Desactiva el modo ambient del reproductor.' },
  { key: 'addonVideoDistillerPreview', tier: 'opcional', icon: 'youtube', title: 'Video Distiller · Preview', detail: 'Experimento local: intenta simplificar la interfaz del mini-video de YouTube solo en Video Distiller. Se puede desactivar aquí sin modificar otros videos.' },
];

// Consentimiento por dominio para aurora.debug.console/network. El backend
// (/db/debug-permisos) existia desde siempre pero no habia UI: los dominios
// solo se podian permitir desde el flujo de la tool, y no habia forma de
// revisarlos ni revocarlos. Reusa Chip/Button/Input: no necesita CSS propio.
function PermisosDominio({ permisos, onSet, onBorrar, debugCdpMode }) {
  const [nuevo, setNuevo] = useState('');
  const entradas = Object.entries(permisos || {}).sort((a, b) => a[0].localeCompare(b[0]));
  const agregar = (estado) => {
    const dominio = nuevo.trim();
    if (!dominio) return;
    setNuevo('');
    onSet(dominio, estado);
  };
  return html`
    <div class="mt-4 border-t border-aurora-border pt-3">
      <div class="text-[11px] text-white/40 mb-2">
        Consentimiento por dominio para <code>aurora.debug.console</code>, <code>aurora.debug.network</code> y <code>aurora.debug.eval</code>.
        Se canoniza quitando <code>www.</code>
        ${debugCdpMode === 'allow'
          ? html` <strong class="text-amber-300/80">Debug/CDP está en "Permitir siempre" arriba: esta lista queda inerte, ningún dominio la consulta.</strong>`
          : debugCdpMode === 'blocked'
            ? html` <strong class="text-amber-300/80">Debug/CDP está "Bloqueado" arriba: esta lista queda inerte, todo se rechaza antes de llegar acá.</strong>`
            : ' Sin permiso acá la captura CDP no arranca.'}
      </div>
      ${entradas.length === 0 && html`<div class="text-white/30 text-xs py-2">Ningún dominio decidido todavía.</div>`}
      ${entradas.map(([dominio, info]) => html`
        <div key=${dominio} class="flex items-center gap-2 py-1 text-xs">
          <span class="flex-1 truncate text-white/80">${dominio}</span>
          <${Chip} active=${info?.estado === 'allow'} onClick=${() => onSet(dominio, 'allow')}>Permitir<//>
          <${Chip} active=${info?.estado === 'deny'} onClick=${() => onSet(dominio, 'deny')}>Bloquear<//>
          <${Button} iconOnly variant="danger" title=${`Olvidar ${dominio}`} onClick=${() => onBorrar(dominio)}><${Icon} name="trash" size=${13} /><//>
        </div>
      `)}
      <div class="flex items-center gap-2 mt-3">
        <${Input}
          value=${nuevo}
          placeholder="ejemplo.com"
          onInput=${e => setNuevo(e.currentTarget.value)}
          onKeyDown=${e => { if (e.key === 'Enter') { e.preventDefault(); agregar('allow'); } }}
        />
        <${Chip} variant="accent" onClick=${() => agregar('allow')}>Permitir<//>
        <${Chip} onClick=${() => agregar('deny')}>Bloquear<//>
      </div>
    </div>
  `;
}

const MSG_TIMING_MAX_MS = 60000;
const clampDelayMs = v => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MSG_TIMING_MAX_MS, Math.round(n));
};
const MSG_TIMING_PRESETS = [
  { label: 'Instantáneo', ms: 0 },
  { label: 'Recomendado · 4s', ms: 4000 },
  { label: 'Seguro · 15s', ms: 15000 },
];
const MSG_TIMING_FIELDS = [
  { field: 'toolDelayMs', title: 'Antes de procesar una tool', hint: 'Aurora detecta la tool y espera esto antes de ejecutarla (ventana para cancelar).' },
  { field: 'autoContinueDelayMs', title: 'Antes de autocontinuar', hint: 'Sólo en turnos sin tool: espera esto antes de mandar el "continúa".' },
];

function Seccion({ titulo, children }) {
  return html`
    <section class="mb-6 min-w-0">
      <h2 class="au-label mb-2">${titulo}</h2>
      <${Panel}><${PanelBody}>${children}<//><//>
    </section>
  `;
}

function ApprovalModeControl({ mode, onPick }) {
  const modes = [
    { id: 'allow', label: 'Concedidos', detail: 'Ejecuta tools protegidas sin volver a preguntar.' },
    { id: 'ask', label: 'Preguntar', detail: 'Muestra una solicitud visible en la campana antes de ejecutar.' },
    { id: 'deny', label: 'Bloqueados', detail: 'Rechaza automáticamente las tools que requieren aprobación.' },
  ];
  return html`<${ThreeOptionControl} mode=${mode} onPick=${onPick} modes=${modes} />`;
}

// Acceso a las pestañas REALES del usuario (fuera del workspace de Aurora).
// Independiente de toolApprovalMode: controla qué pestañas puede TOCAR el
// agente, no si necesita confirmar cada tool.
function ThreeOptionControl({ mode, onPick, modes }) {
  return html`
    <div class="grid gap-2 sm:grid-cols-3">
      ${modes.map(item => html`
        <button
          type="button"
          class=${`rounded-md border px-3 py-2 text-left transition ${mode === item.id ? 'border-aurora-accent bg-aurora-accent/10' : 'border-aurora-border bg-aurora-surface-1 hover:bg-aurora-surface-2'}`}
          onClick=${() => onPick(item.id)}
          aria-pressed=${mode === item.id ? 'true' : 'false'}
        >
          <div class="text-xs font-semibold text-aurora-text">${item.label}</div>
          <div class="mt-1 text-[10px] text-aurora-text-dim">${item.detail}</div>
        </button>
      `)}
    </div>
  `;
}

function UserTabsAccessControl({ mode, onPick }) {
  const modes = [
    { id: 'ask', label: 'Preguntar', detail: 'Autoriza temporalmente tus pestañas al enumerarlas (10 min).' },
    { id: 'workspace', label: 'Solo workspace', detail: 'Nunca toca tus pestañas; usa únicamente su propio workspace.' },
    { id: 'allow', label: 'Permitir', detail: 'Acceso permanente a tus pestañas, sin volver a preguntar.' },
  ];
  return html`<${ThreeOptionControl} mode=${mode} onPick=${onPick} modes=${modes} />`;
}

// Atajos de teclado enviados por CDP. En 'ask' sólo se permiten teclas de
// navegación (flechas, Tab, Escape...). 'allow' habilita letras, números y
// combinaciones con Ctrl/Alt/Meta. 'blocked' corta todo.
function BrowserKeysControl({ mode, onPick }) {
  const modes = [
    { id: 'ask', label: 'Preguntar', detail: 'Sólo navegación (flechas, Tab, Escape). Los atajos con Ctrl/Alt piden permiso.' },
    { id: 'blocked', label: 'Bloqueados', detail: 'Ninguna tecla se envía al navegador.' },
    { id: 'allow', label: 'Permitir', detail: 'Cualquier tecla, incluyendo letras y atajos con Ctrl/Alt/Meta.' },
  ];
  return html`<${ThreeOptionControl} mode=${mode} onPick=${onPick} modes=${modes} />`;
}

// Política global de aurora.debug.console/network/eval (CDP). 'allow' salta
// el consentimiento por dominio de debug_permisos por completo; 'blocked'
// corta todo antes; 'ask' (default) deja el flujo actual de aprobar dominio
// por dominio vía aurora.debug.consent.
function DebugCdpModeControl({ mode, onPick }) {
  const modes = [
    { id: 'ask', label: 'Preguntar por dominio', detail: 'Cada dominio nuevo pide consentimiento antes de inspeccionarlo (CDP).' },
    { id: 'blocked', label: 'Bloqueado', detail: 'Ninguna tool de debug/CDP puede inspeccionar ningún dominio.' },
    { id: 'allow', label: 'Permitir siempre', detail: 'Salta el consentimiento por dominio; cualquier pestaña puede inspeccionarse.' },
  ];
  return html`<${ThreeOptionControl} mode=${mode} onPick=${onPick} modes=${modes} />`;
}

function ToolFormatControl({ mode, onPick, channel }) {
  const local = channel === 'local';
  const modes = [
    {
      id: 'default', label: 'Predeterminado',
      detail: local
        ? 'Pi conserva su function calling nativo actual.'
        : 'Aurora conserva el JSON compacto actual.',
    },
    {
      id: 'json', label: 'JSON',
      detail: local
        ? 'Aurora Tool Native: el modelo escribe JSON y Aurora lo convierte a tool_calls.'
        : 'Fuerza bloques JSON compactos en proveedores web.',
    },
    {
      id: 'xml', label: 'XML',
      detail: local
        ? 'El modelo escribe XML textual; Aurora lo convierte a tool_calls.'
        : 'Permite tool_call XML cercado o suelto en proveedores web.',
    },
  ];
  return html`<${ThreeOptionControl} mode=${mode} onPick=${onPick} modes=${modes} />`;
}

function CommandToggle({ enabled, icon, title, detail, onChange }) {
  return html`
    <label class="">
      <input type="checkbox" checked=${enabled} onChange=${onChange} />
      <span class=""><${Icon} name=${icon} size=${15} /><//>
      <span class=""><strong>${title}</strong><small>${detail}</small></span>
      <span class=${`${enabled ? 'is-on' : ''}`}>${enabled ? 'Activo' : 'Apagado'}</span>
    </label>
  `;
}

const CATEGORY_LABELS = {
  cosmic: 'Cósmico', cyberpunk: 'Cyberpunk', gothic: 'Gótico', abysmal: 'Abismal',
  infernal: 'Infernal', sakura: 'Sakura', arctic: 'Ártico', neutral: 'Neutro',
  precious: 'Preciosos',
};

function AtmosphereGrid({ items, activo, onPick, kind = 'scene' }) {
  return html`
    <div class="" data-kind=${kind}>
      <${ToggleGroup} type="single" value=${activo} onValueChange=${onPick}>
        ${items.map(item => html`
          <${ToggleGroupItem} key=${item.id} title=${item.description || item.name} value=${item.id} className=${"au-card-toggle-item"}>
            <${ItemMedia} icon=${item.icon || 'none'} style=${item.accent ? `color:${item.accent};border-color:color-mix(in srgb,${item.accent} 38%,var(--aurora-border));` : undefined} />
            <${ItemContent}>
              <${ItemTitle}>${item.shortName || item.name.split(' · ')[0]}<//>
              <${ItemDescription}>${item.behavior || CATEGORY_LABELS[item.category] || 'Neutro'}<//>
            <//>
          <//>
        `)}
      <//>
    </div>
  `;
}

function ThemePicker({ temaActivo, modoActivo, temaAuto, onTheme, onMode, onAuto }) {
  const activeTheme = THEMES.find(x => x.id === temaActivo) || THEMES[0];
  const [categoria, setCategoria] = useState(activeTheme.category);

  useEffect(() => {
    const selected = THEMES.find(x => x.id === temaActivo);
    if (selected?.category && selected.category !== categoria) setCategoria(selected.category);
  }, [temaActivo]);

  const categories = [...new Set(THEMES.map(x => x.category))];
  const items = THEMES.filter(x => x.category === categoria).map(x => ({ ...x, icon: 'spark' }));
  return html`
    <div class="">
      <div class=""><span>Apariencia</span>Contraste base</div>
      <${AtmosphereGrid}
        kind="mode"
        items=${[
          { id: 'dark', name: 'Oscuro', icon: 'moon', behavior: 'Baja luminancia', description: 'Superficies oscuras y contraste contenido.' },
          { id: 'light', name: 'Claro', icon: 'sun', behavior: 'Alta luminancia', description: 'Superficies claras y contraste diurno.' },
        ]}
        activo=${modoActivo}
        onPick=${onMode}
      />
    </div>
    <label class="">
      <input type="checkbox" checked=${temaAuto} onChange=${onAuto} />
      <span class=""><${Icon} name="clock" size=${15} /><//>
      <span class="">
        <strong>Tema automático</strong>
        <small>Cambia el color según la hora local</small>
      </span>
      <span class=${`${temaAuto ? 'is-on' : ''}`}>${temaAuto ? temaPorHora() : 'Manual'}</span>
    </label>
    <div class="">
      <div class="" aria-label="Filtrar temas por familia">
        ${categories.map(id => html`
          <${Chip} key=${id} active=${categoria === id} onClick=${() => setCategoria(id)}>${CATEGORY_LABELS[id] || id}<//>
        `)}
      </div>
      <div class=""><span>${CATEGORY_LABELS[categoria] || categoria}</span>${items.length} paletas</div>
      <${AtmosphereGrid} kind="theme" items=${items} activo=${temaActivo} onPick=${onTheme} />
    </div>
  `;
}

function BackgroundPreview({ item, series }) {
  const empty = !item;
  return html`
    <div
      class=""
      data-scene=${item?.scene || 'none'}
      data-category=${item?.category || 'neutral'}
      data-series=${series}
      aria-label=${empty ? 'Sin fondo seleccionado' : `Vista conceptual de ${item.name}`}
    >
      <div class="" aria-hidden="true"></div>
      <div class="" aria-hidden="true"></div>
      <div class="">
        <span class=""><${Icon} name=${item?.icon || 'none'} size=${18} /><//>
        <div class="min-w-0">
          <div class="text-sm font-semibold truncate">${item?.name || 'Sin fondo'}</div>
          <div class="text-[10px] text-white/45 uppercase tracking-wider">
            ${empty ? 'Lienzo neutro' : `${CATEGORY_LABELS[item.category] || item.category} · ${BACKGROUND_SERIES.find(x => x.id === series)?.name || series}`}
          </div>
        </div>
      </div>
    </div>
  `;
}

function HudPreview({ item }) {
  return html`
    <div class="atmosphere-hud-preview" data-preview-hud=${item?.id || 'none'}>
      <div class="atmosphere-hud-rail" aria-hidden="true">
        <span></span><span class="is-active"></span><span></span>
      </div>
      <div class="">
        <div class="atmosphere-hud-heading">
          <${Icon} name=${item?.icon || 'none'} size=${16} />
          <span>${item?.name || 'Sin HUD'}</span>
          <small>${item?.behavior || 'Neutro'}</small>
        </div>
        <div class="atmosphere-hud-panel">
          <span></span><span></span><span></span>
        </div>
        <div class="">
          <i></i><i class="is-active"></i><i></i>
        </div>
      </div>
    </div>
  `;
}

function BackgroundPicker({ activo, onPick }) {
  const activeItem = BACKGROUNDS.find(x => x.id === activo);
  const [serie, setSerie] = useState(activeItem?.series || 'remake');
  const [categoria, setCategoria] = useState(activeItem?.category || 'cosmic');

  useEffect(() => {
    const selected = BACKGROUNDS.find(x => x.id === activo);
    if (selected?.series && selected.series !== serie) setSerie(selected.series);
    if (selected?.category && selected.category !== categoria) setCategoria(selected.category);
  }, [activo]);

  const meta = BACKGROUND_SERIES.find(x => x.id === serie) || BACKGROUND_SERIES[0];
  const seriesItems = BACKGROUNDS.filter(x => x.series === serie);
  const categories = [...new Set(seriesItems.map(x => x.category))];
  const items = seriesItems.filter(x => x.category === categoria);
  return html`
    <div class="min-w-0">
      <${BackgroundPreview} item=${activeItem} series=${activeItem?.series || serie} />
      <div class="flex flex-wrap gap-2 mb-2">
        ${BACKGROUND_SERIES.map(s => html`
          <${Chip} key=${s.id} active=${serie === s.id} onClick=${() => setSerie(s.id)}>
            ${s.name}
          <//>
        `)}
      </div>
      <div class="text-[11px] text-white/35 mb-3">${meta.description}</div>
      <div class="" aria-label="Filtrar fondos por atmósfera">
        ${categories.map(id => html`
          <${Chip} key=${id} active=${categoria === id} onClick=${() => setCategoria(id)}>
            ${CATEGORY_LABELS[id] || id}
          <//>
        `)}
      </div>
      <div class=""><span>${CATEGORY_LABELS[categoria] || categoria}</span>${items.length} escenas</div>
      <${AtmosphereGrid}
        items=${[{ id: 'none', shortName: 'Sin fondo', name: 'Sin fondo', icon: 'none', category: 'neutral' }, ...items]}
        activo=${activo}
        onPick=${onPick}
      />
    </div>
  `;
}

export default function Ajustes() {
  const [temaActivo, setTemaActivo] = useState(theme.value);
  const [modoActivo, setModoActivo] = useState(themeMode.value);
  const [bgActivo, setBgActivo] = useState(background.value);
  const [hudActivo, setHudActivo] = useState(hud.value);
  const [listaLLMs, setListaLLMs] = useState(llms.value);
  const [nombre, setNombre] = useState('');
  const [url, setUrl] = useState('');
  const [msg, setMsg] = useState('');
  const [temaAuto, setTemaAuto] = useState(false);
  const [fondosAnimados, setFondosAnimados] = useState(document.documentElement.dataset.motion !== 'off');
  const [extensiones, setExtensiones] = useState([]);
  const [estadosExt, setEstadosExt] = useState({});
  const [assistantDraft, setAssistantDraft] = useState(assistantIdentity.value);
  const [assistantSaving, setAssistantSaving] = useState(false);
  const [features, setFeatures] = useState(commandFeatures.value);
  const [boldMode, setBoldMode] = useState('green');
  const [boldColor, setBoldColor] = useState('#3ecf6a');
  const [msgTiming, setMsgTiming] = useState({ toolDelayMs: 0, autoContinueDelayMs: 0 });
  const [customTiming, setCustomTiming] = useState(() => new Set());
  const [approvalMode, setApprovalMode] = useState('ask');
  const [userTabAccess, setUserTabAccess] = useState('ask');
  const [browserKeysMode, setBrowserKeysMode] = useState('ask');
  const [debugCdpMode, setDebugCdpMode] = useState('ask');
  const [localToolFormat, setLocalToolFormat] = useState('default');
  const [cloudToolFormat, setCloudToolFormat] = useState('default');
  const [permisosDominio, setPermisosDominio] = useState({});
  const [labs, setLabs] = useState([]);
  const [labActivo, setLabActivo] = useState(null);
  const [labNombre, setLabNombre] = useState('');
  const [labRenombre, setLabRenombre] = useState('');
  const [labBusy, setLabBusy] = useState(false);

  useEffect(() => {
    cargarLLMs();
    loadAssistantIdentity();
    loadCommandFeatures();
    cargarPermisosDominio();
    cargarLabs();
    getJSON('/db/ajustes/tema_auto').then(r => setTemaAuto(r?.valor === '1')).catch(() => {});
    getJSON('/db/ajustes/toolApprovalMode').then(r => {
      const mode = ['allow', 'ask', 'deny'].includes(r?.valor) ? r.valor : 'ask';
      setApprovalMode(mode);
    }).catch(() => {});
    getJSON('/db/ajustes/userTabAccess').then(r => {
      const mode = ['allow', 'ask', 'workspace'].includes(r?.valor) ? r.valor : 'ask';
      setUserTabAccess(mode);
    }).catch(() => {});
    getJSON('/db/ajustes/browserKeysMode').then(r => {
      const mode = ['allow', 'ask', 'blocked'].includes(r?.valor) ? r.valor : 'ask';
      setBrowserKeysMode(mode);
    }).catch(() => {});
    getJSON('/db/ajustes/debugCdpMode').then(r => {
      const mode = ['allow', 'ask', 'blocked'].includes(r?.valor) ? r.valor : 'ask';
      setDebugCdpMode(mode);
    }).catch(() => {});
    getJSON('/db/ajustes/localToolFormat').then(r => {
      setLocalToolFormat(['default', 'json', 'xml'].includes(r?.valor) ? r.valor : 'default');
    }).catch(() => {});
    getJSON('/db/ajustes/cloudToolFormat').then(r => {
      setCloudToolFormat(['default', 'json', 'xml'].includes(r?.valor) ? r.valor : 'default');
    }).catch(() => {});
    getJSON('/db/ajustes/backgroundMotion').then(r => {
      const enabled = r?.valor !== '0';
      setFondosAnimados(enabled);
      aplicarAnimacionFondos(enabled);
    }).catch(() => {});
    getJSON('/db/extensions')
      .then(r => {
        setExtensiones(r?.registry?.extensions || []);
        setEstadosExt(r?.states || {});
      })
      .catch(() => {});
    getJSON('/db/extensions/bold')
      .then(r => {
        const cfg = r?.config || {};
        if (['green', 'aurora', 'custom'].includes(cfg.mode)) setBoldMode(cfg.mode);
        if (/^#[0-9a-fA-F]{6}$/.test(cfg.boldColor || '')) setBoldColor(cfg.boldColor);
      })
      .catch(() => {});
    getJSON('/db/ajustes/messageTiming')
      .then(r => {
        try {
          const cfg = JSON.parse(r?.valor || '{}') || {};
          setMsgTiming({
            toolDelayMs: clampDelayMs(cfg.toolDelayMs),
            autoContinueDelayMs: clampDelayMs(cfg.autoContinueDelayMs),
          });
        } catch (_) {}
      })
      .catch(() => {});
    const subs = [
      theme.subscribe(setTemaActivo),
      themeMode.subscribe(setModoActivo),
      background.subscribe(setBgActivo),
      hud.subscribe(setHudActivo),
      llms.subscribe(setListaLLMs),
      assistantIdentity.subscribe(value => setAssistantDraft({ ...value })),
      commandFeatures.subscribe(value => setFeatures({ ...value })),
    ];
    return () => subs.forEach(u => u());
  }, []);

  useEffect(() => registerAIView({
    id: 'ajustes',
    description: 'Configuración de apariencia, atmósfera, HUD, proveedores e integraciones de Aurora.',
    actions: {
      status: { description: 'Devuelve la configuración visual e integraciones visibles.', readOnly: true, run: () => ({ theme: temaActivo, mode: modoActivo, background: bgActivo, hud: hudActivo, autoTheme: temaAuto, approvalMode, localToolFormat, cloudToolFormat, llms: listaLLMs.length, extensions: extensiones.length }) },
      list_visuals: { description: 'Lista identidades, fondos y HUDs disponibles.', readOnly: true, run: () => ({ themes: THEMES.map(x => x.id), backgrounds: BACKGROUNDS.map(x => x.id), huds: HUDS.map(x => x.id) }) },
      set_theme: { description: 'Cambia identidad visual y, opcionalmente, luminancia.', input: { theme: { type: 'string', required: true }, mode: { type: 'string', enum: ['dark', 'light'], required: false } }, run: async ({ theme: id, mode }) => { if (!THEMES.some(x => x.id === id)) throw new Error(`Tema desconocido: ${id}`); await guardarTema(id); if (mode) await guardarThemeMode(mode); return { theme: id, mode: mode || modoActivo }; } },
      set_atmosphere: { description: 'Cambia fondo y/o HUD usando IDs del catálogo.', input: { background: { type: 'string', required: false }, hud: { type: 'string', required: false } }, run: async ({ background: bg, hud: nextHud }) => { if (bg) { if (!BACKGROUNDS.some(x => x.id === bg)) throw new Error(`Fondo desconocido: ${bg}`); await guardarBackground(bg); } if (nextHud) { if (!HUDS.some(x => x.id === nextHud)) throw new Error(`HUD desconocido: ${nextHud}`); await guardarHud(nextHud); } return { background: bg || bgActivo, hud: nextHud || hudActivo }; } },
    },
  }), [temaActivo, modoActivo, bgActivo, hudActivo, temaAuto, approvalMode, localToolFormat, cloudToolFormat, listaLLMs.length, extensiones.length]);

  const toggleTemaAuto = async () => {
    const nuevo = !temaAuto;
    setTemaAuto(nuevo);
    await putJSON('/db/ajustes/tema_auto', { valor: nuevo ? '1' : '0' }).catch(() => {});
    if (nuevo) { setTheme(temaPorHora()); iniciarTemaAuto(); }
    else detenerTemaAuto();
  };

  const repetirTutorial = () => {
    globalThis.__aurora_mostrarTutorial?.();
  };

  const agregarLLM = async () => {
    if (!nombre.trim() || !url.trim()) return;
    try {
      await crearLLM(nombre.trim(), url.trim());
      setNombre('');
      setUrl('');
      mostrarTemporal(setMsg, 'LLM agregado', { delay: 2500 });
    } catch (e) {
      mostrarTemporal(setMsg, `Error: ${e.message}`, { delay: 2500 });
    }
  };

  const toggleExtension = async (ext) => {
    const actual = estadosExt[ext.id]?.enabled === true;
    const next = { enabled: !actual, config: estadosExt[ext.id]?.config || null };
    setEstadosExt(prev => ({ ...prev, [ext.id]: next }));
    try {
      await putJSON(`/db/extensions/${ext.id}`, next);
      mostrarTemporal(setMsg, `${ext.id} ${next.enabled ? 'activada' : 'desactivada'}`, { delay: 1800 });
    } catch (err) {
      setEstadosExt(prev => ({ ...prev, [ext.id]: estadosExt[ext.id] || {} }));
      mostrarTemporal(setMsg, `Error extensión: ${err.message}`, { delay: 2500 });
    }
  };

  const toggleAnimacionFondos = async () => {
    const enabled = !fondosAnimados;
    setFondosAnimados(enabled);
    aplicarAnimacionFondos(enabled);
    try {
      await guardarAnimacionFondos(enabled);
    } catch (error) {
      setFondosAnimados(!enabled);
      aplicarAnimacionFondos(!enabled);
      mostrarTemporal(setMsg, `No se pudo guardar la animación: ${error.message}`, { delay: 2500 });
    }
  };

  let boldCfgTimer = null;
  const aplicarBoldConfig = ({ mode = boldMode, color = boldColor } = {}) => {
    const hex = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#3ecf6a';
    setBoldMode(mode);
    setBoldColor(hex);
    clearTimeout(boldCfgTimer);
    boldCfgTimer = setTimeout(() => {
      // Manda también el acento actual de Aurora: así el modo "Color de Aurora"
      // no depende de que el SW tenga el tema cacheado.
      let auroraAccent = '';
      try { auroraAccent = leerTokensAurora().accent || ''; } catch (_) {}
      const auroraAnimated = document.documentElement.dataset.tema === 'aurora';
      bgRequest({ type: 'AURORA_BOLD_SET_CONFIG', enabled: true, config: { mode, boldColor: hex, auroraAccent, auroraAnimated } }).catch(() => {});
    }, 150);
  };

  const aplicarMsgTiming = next => {
    const clean = {
      toolDelayMs: clampDelayMs(next.toolDelayMs),
      autoContinueDelayMs: clampDelayMs(next.autoContinueDelayMs),
    };
    setMsgTiming(clean);
    bgRequest({ type: 'AURORA_MSG_TIMING_SET', config: clean }).catch(() => {});
  };

  const toggleCommandFeature = async key => {
    const enabled = !features[key];
    try {
      await setCommandFeature(key, enabled);
      // Los add-ons viven en tabs fuera de esta página (proveedores, YouTube):
      // hay que avisarle al service worker para que difunda el estado.
      if (EXTENSION_BROADCAST_FLAGS.includes(key)) {
        try { await bgRequest({ type: 'AURORA_ADDONS_SET', states: { ...commandFeatures.value } }); } catch (_) {}
      }
      if (key === 'boldGreen' && enabled) aplicarBoldConfig({ mode: boldMode, color: boldColor });
      mostrarTemporal(setMsg, `${enabled ? 'Activado' : 'Desactivado'} · ${key}`, { delay: 1800 });
    } catch (error) {
      mostrarTemporal(setMsg, `No se pudo guardar: ${error.message}`, { delay: 2500 });
    }
  };

  const cargarPermisosDominio = () => getJSON('/db/debug-permisos')
    .then(r => setPermisosDominio(r && typeof r === 'object' ? r : {}))
    .catch(() => {});

  const guardarPermisoDominio = async (dominio, estado) => {
    try {
      const res = await postJSON('/db/debug-permisos', { dominio, estado });
      if (!res?.ok) throw new Error(res?.error || 'el servidor rechazó el permiso');
      await cargarPermisosDominio();
      const que = estado === 'allow' ? 'permitido' : estado === 'deny' ? 'bloqueado' : 'olvidado';
      mostrarTemporal(setMsg, `${dominio} · ${que}`, { delay: 1800 });
    } catch (error) {
      mostrarTemporal(setMsg, `No se pudo guardar el permiso: ${error.message}`, { delay: 2500 });
    }
  };

  const cargarLabs = async () => {
    try {
      const data = await getJSON('/labs');
      setLabs(Array.isArray(data?.labs) ? data.labs : []);
      setLabActivo(data?.active || null);
      if (data?.active) setLabRenombre(data.active);
    } catch (_) {}
  };

  const crearOReutilizarLab = async () => {
    const name = labNombre.trim();
    if (!name || labBusy) return;
    setLabBusy(true);
    try {
      const result = await postJSON('/labs', { name });
      await cargarLabs();
      setLabNombre('');
      setLabRenombre(result?.lab?.name || name);
      const scan = result?.lab?.scan;
      const detalle = result?.reused
        ? `Lab ${name} conectado · ${scan?.files ?? 0} archivos detectados`
        : `Lab ${name} creado`;
      mostrarTemporal(setMsg, detalle, { delay: 3200 });
    } catch (error) {
      mostrarTemporal(setMsg, `No se pudo preparar el Lab: ${error.message}`, { delay: 3200 });
    } finally {
      setLabBusy(false);
    }
  };

  const activarLab = async name => {
    if (!name || labBusy) return;
    setLabBusy(true);
    try {
      await postJSON(`/labs/${encodeURIComponent(name)}/activate`, {});
      await cargarLabs();
      setLabRenombre(name);
      mostrarTemporal(setMsg, `Lab activo · ${name}`, { delay: 1800 });
    } catch (error) {
      mostrarTemporal(setMsg, `No se pudo activar el Lab: ${error.message}`, { delay: 2800 });
    } finally {
      setLabBusy(false);
    }
  };

  const renombrarLab = async () => {
    const current = labActivo;
    const next = labRenombre.trim();
    if (!current || !next || current === next || labBusy) return;
    setLabBusy(true);
    try {
      await postJSON(`/labs/${encodeURIComponent(current)}/rename`, { name: next });
      await cargarLabs();
      setLabRenombre(next);
      mostrarTemporal(setMsg, `Lab renombrado · ${current} → ${next}`, { delay: 2800 });
    } catch (error) {
      mostrarTemporal(setMsg, `No se pudo renombrar el Lab: ${error.message}`, { delay: 3200 });
    } finally {
      setLabBusy(false);
    }
  };

  const guardarApprovalMode = async mode => {
    if (!['allow', 'ask', 'deny'].includes(mode)) return;
    const previous = approvalMode;
    setApprovalMode(mode);
    try {
      await putJSON('/db/ajustes/toolApprovalMode', { valor: mode });
      mostrarTemporal(setMsg, `Permisos · ${mode === 'allow' ? 'concedidos' : mode === 'deny' ? 'bloqueados' : 'preguntar'}`, { delay: 1800 });
    } catch (error) {
      setApprovalMode(previous);
      mostrarTemporal(setMsg, `No se pudo guardar la política: ${error.message}`, { delay: 2500 });
    }
  };

  const guardarUserTabAccess = async mode => {
    if (!['allow', 'ask', 'workspace'].includes(mode)) return;
    const previous = userTabAccess;
    setUserTabAccess(mode);
    try {
      await putJSON('/db/ajustes/userTabAccess', { valor: mode });
      try { bgRequest({ type: 'AURORA_USER_TAB_ACCESS_SET', mode }); } catch (_) {}
      mostrarTemporal(setMsg, `Acceso a pestañas · ${mode === 'allow' ? 'permitir' : mode === 'workspace' ? 'solo workspace' : 'preguntar'}`, { delay: 1800 });
    } catch (error) {
      setUserTabAccess(previous);
      mostrarTemporal(setMsg, `No se pudo guardar el acceso: ${error.message}`, { delay: 2500 });
    }
  };

  const guardarBrowserKeysMode = async mode => {
    if (!['allow', 'ask', 'blocked'].includes(mode)) return;
    const previous = browserKeysMode;
    setBrowserKeysMode(mode);
    try {
      await putJSON('/db/ajustes/browserKeysMode', { valor: mode });
      try { bgRequest({ type: 'AURORA_BROWSER_KEYS_SET', mode }); } catch (_) {}
      mostrarTemporal(setMsg, `Atajos del navegador · ${mode === 'allow' ? 'permitir' : mode === 'blocked' ? 'bloqueados' : 'preguntar'}`, { delay: 1800 });
    } catch (error) {
      setBrowserKeysMode(previous);
      mostrarTemporal(setMsg, `No se pudo guardar los atajos: ${error.message}`, { delay: 2500 });
    }
  };

  const guardarDebugCdpMode = async mode => {
    if (!['allow', 'ask', 'blocked'].includes(mode)) return;
    const previous = debugCdpMode;
    setDebugCdpMode(mode);
    try {
      await putJSON('/db/ajustes/debugCdpMode', { valor: mode });
      mostrarTemporal(setMsg, `Debug/CDP · ${mode === 'allow' ? 'permitir siempre' : mode === 'blocked' ? 'bloqueado' : 'preguntar por dominio'}`, { delay: 1800 });
    } catch (error) {
      setDebugCdpMode(previous);
      mostrarTemporal(setMsg, `No se pudo guardar Debug/CDP: ${error.message}`, { delay: 2500 });
    }
  };

  const guardarToolFormat = async (channel, mode) => {
    if (!['default', 'json', 'xml'].includes(mode)) return;
    const local = channel === 'local';
    const previous = local ? localToolFormat : cloudToolFormat;
    const setter = local ? setLocalToolFormat : setCloudToolFormat;
    const key = local ? 'localToolFormat' : 'cloudToolFormat';
    setter(mode);
    try {
      await putJSON(`/db/ajustes/${key}`, { valor: mode });
      mostrarTemporal(setMsg, `Formato ${local ? 'local' : 'nube'} · ${mode}`, { delay: 1800 });
    } catch (error) {
      setter(previous);
      mostrarTemporal(setMsg, `No se pudo guardar el formato: ${error.message}`, { delay: 2500 });
    }
  };

  const guardarIdentidad = async () => {
    setAssistantSaving(true);
    try {
      const saved = await saveAssistantIdentity(assistantDraft);
      setAssistantDraft({ ...saved });
      mostrarTemporal(setMsg, 'Identidad de AI Chat guardada', { delay: 2200 });
    } catch (error) {
      mostrarTemporal(setMsg, `Error guardando identidad: ${error.message}`, { delay: 3000 });
    } finally {
      setAssistantSaving(false);
    }
  };

  const elegirAvatar = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const avatar = await avatarFileToDataUrl(file);
      setAssistantDraft(current => ({ ...current, avatar }));
    } catch (error) {
      mostrarTemporal(setMsg, error.message, { delay: 3000 });
    }
  };

  const restaurarIdentidad = () => setAssistantDraft({ ...DEFAULT_ASSISTANT_IDENTITY });

  const exportarJSON = () => {
    descargarJSON('aurora-ajustes.json', crearSnapshotAjustes({
      theme: temaActivo,
      themeMode: modoActivo,
      background: bgActivo,
      hud: hudActivo,
      llms: listaLLMs,
      extensions: { registry: extensiones, states: estadosExt },
      assistantIdentity: assistantDraft,
      toolApprovalMode: approvalMode,
      localToolFormat,
      cloudToolFormat,
    }));
  };

  // El snapshot de ajustes es deliberadamente pequeño. Este respaldo, en
  // cambio, incluye los datos del usuario (notas, chats, prompts, etc.) y usa
  // el contrato /db/backup para que el servidor mantenga el aislamiento entre
  // usuarios.
  const exportarBaseCompleta = async () => {
    try {
      const response = await fetch(`${BASE}/db/backup`, { headers: hdrs() });
      if (!response.ok) throw new Error(`No se pudo exportar la base (${response.status})`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `aurora-backup-${Date.now()}.json`;
      link.click();
      URL.revokeObjectURL(url);
      mostrarTemporal(setMsg, 'Respaldo completo descargado', { delay: 2500 });
    } catch (error) {
      mostrarTemporal(setMsg, `No se pudo exportar la base: ${error.message}`, { delay: 3000 });
    }
  };

  const importarBaseCompleta = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const backup = await leerJSONArchivo(file);
      if (!backup || typeof backup !== 'object' || !backup.tablas || typeof backup.tablas !== 'object') {
        throw new Error('El archivo no es un respaldo completo de Aurora');
      }
      const tables = Object.keys(backup.tablas).length;
      if (!(await ConfirmDialog.show({ title: 'Restaurar respaldo', message: `¿Restaurar ${tables} tablas desde "${file.name}"? Los registros con el mismo ID se reemplazarán.`, confirmLabel: 'Restaurar', danger: true }))) return;
      const result = await postJSON('/db/backup/restore', backup);
      if (!result?.ok) throw new Error(result?.error || 'El servidor rechazó el respaldo');
      const restored = Object.values(result.restaurados || {}).reduce((total, count) => total + Number(count || 0), 0);
      mostrarTemporal(setMsg, `Base restaurada: ${restored} registros. Recargá Aurora para ver todas las vistas actualizadas.`, { delay: 5000 });
    } catch (error) {
      mostrarTemporal(setMsg, `No se pudo restaurar la base: ${error.message}`, { delay: 3500 });
    }
  };

  const importarJSON = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const data = await leerJSONArchivo(file);
      if (data?.theme) await guardarTema(data.theme);
      if (data?.themeMode) await guardarThemeMode(data.themeMode);
      if (data?.background) await guardarBackground(data.background);
      if (data?.hud) await guardarHud(data.hud);
      if (data?.assistantIdentity) await saveAssistantIdentity(data.assistantIdentity);
      if (['allow', 'ask', 'deny'].includes(data?.toolApprovalMode)) {
        await putJSON('/db/ajustes/toolApprovalMode', { valor: data.toolApprovalMode });
        setApprovalMode(data.toolApprovalMode);
      }
      if (['default', 'json', 'xml'].includes(data?.localToolFormat)) {
        await putJSON('/db/ajustes/localToolFormat', { valor: data.localToolFormat });
        setLocalToolFormat(data.localToolFormat);
      }
      if (['default', 'json', 'xml'].includes(data?.cloudToolFormat)) {
        await putJSON('/db/ajustes/cloudToolFormat', { valor: data.cloudToolFormat });
        setCloudToolFormat(data.cloudToolFormat);
      }
      mostrarTemporal(setMsg, 'Ajustes importados', { delay: 2500 });
    } catch (err) {
      mostrarTemporal(setMsg, `Error importando: ${err.message}`, { delay: 2500 });
    }
  };

  return html`
    <div class="w-full max-w-3xl p-4">
      <h1 class="flex items-center gap-2 text-lg font-semibold mb-4"><${Icon} name="settings" size=${19} /> Ajustes</h1>
      ${msg && html`<div class="mb-3 text-xs text-emerald-300">${msg}</div>`}

      <${Seccion} titulo="AI Chat">
        <div class="flex flex-wrap items-center gap-4">
          <div class="w-24 h-24 rounded-2xl overflow-hidden border border-white/10 bg-black/20 flex items-center justify-center">
            <${AvatarFigure}
              state="ready"
              mode="settings"
              manifest=${createAssistantAvatarManifest(assistantDraft)}
            />
          </div>
          <div class="flex-1 min-w-[220px] space-y-2">
            <label class="block">
              <span class="block text-[11px] text-white/45 mb-1">Nombre de tu AI local</span>
              <${Input}
                value=${assistantDraft.name}
                maxlength="40"
                placeholder="Asistente"
                onInput=${event => setAssistantDraft(current => ({ ...current, name: event.target.value }))}
              />
            </label>
            <div class="flex flex-wrap gap-2">
              <label class="relative">
                <${Chip}><${Icon} name="upload" size=${13}/> Elegir avatar<//>
                <input type="file" accept="image/png,image/jpeg,image/webp" class="absolute inset-0 opacity-0 cursor-pointer" onChange=${elegirAvatar}/>
              </label>
              ${assistantDraft.avatar && html`<${Chip} onClick=${() => setAssistantDraft(current => ({ ...current, avatar: null }))}>Quitar imagen<//>`}
              <${Chip} onClick=${restaurarIdentidad}>Predeterminado<//>
              <${Chip} variant="accent" disabled=${assistantSaving} onClick=${guardarIdentidad}>
                ${assistantSaving ? 'Guardando…' : 'Guardar identidad'}
              <//>
            </div>
            <p class="text-[11px] text-white/35">El nombre y avatar pertenecen al usuario activo. La imagen se recorta y comprime localmente; el valor predeterminado es una presencia abstracta.</p>
          </div>
        </div>
      <//>

      <${Seccion} titulo="Tema">
        <${ThemePicker}
          temaActivo=${temaActivo}
          modoActivo=${modoActivo}
          temaAuto=${temaAuto}
          onTheme=${guardarTema}
          onMode=${guardarThemeMode}
          onAuto=${toggleTemaAuto}
        />
      <//>

      <${Seccion} titulo="Fondo">
        <div class="text-[11px] text-white/40 mb-3">Elige primero una familia visual; la escena activa se actualiza al instante detrás de Aurora.</div>
        <label class="mb-3">
          <input type="checkbox" checked=${fondosAnimados} onChange=${toggleAnimacionFondos} />
          <span class=""><${Icon} name="repeat" size=${15} /><//>
          <span class="">
            <strong>Animar fondos</strong>
            <small>Mantiene la escena en movimiento mientras Aurora esté visible</small>
          </span>
          <span class=${`${fondosAnimados ? 'is-on' : ''}`}>${fondosAnimados ? 'Siempre' : 'Pausado'}</span>
        </label>
        <${BackgroundPicker} activo=${bgActivo} onPick=${guardarBackground} />
      <//>

      <${Seccion} titulo="HUD de interfaz">
        <${HudPreview} item=${HUDS.find(x => x.id === hudActivo)} />
        <div class="text-[11px] text-white/40 mb-3">El HUD actúa sobre la interfaz real: foco, paneles, navegación y procesos activos. No sustituye el fondo.</div>
        <${AtmosphereGrid}
          kind="hud"
          items=${[{ id: 'none', name: 'Sin HUD', icon: 'none', behavior: 'Neutro', description: 'Interfaz sin decoración funcional.' }, ...HUDS]}
          activo=${hudActivo}
          onPick=${guardarHud}
        />
        ${hudActivo !== 'none' && html`<div class=""><span>${HUDS.find(x => x.id === hudActivo)?.behavior}</span>${HUDS.find(x => x.id === hudActivo)?.description || ''}</div>`}
      <//>

      <${Seccion} titulo="LLMs Cloud personalizados">
        <div class="flex flex-wrap gap-2 mb-3">
          <${Input}
            class="flex-1 min-w-0 basis-32"
            placeholder="Nombre (ej: DeepSeek)"
            value=${nombre}
            onInput=${e => setNombre(e.target.value)}
          />
          <${Input}
            class="flex-[2] min-w-0 basis-48"
            placeholder="https://chat.ejemplo.com"
            value=${url}
            onInput=${e => setUrl(e.target.value)}
          />
          <${Button} iconOnly onClick=${agregarLLM} title="Agregar LLM"><${Icon} name="plus" size=${15} /><//>
        </div>
        ${listaLLMs.length === 0 && html`<div class="text-xs text-white/30">Sin LLMs custom</div>`}
        ${listaLLMs.map(l => html`
          <div key=${l.id} class="flex items-center gap-2 py-1 text-xs border-t border-white/5">
            ${l.icono && html`<img src=${l.icono} class="w-4 h-4 rounded" onError=${e => e.target.style.display = 'none'} />`}
            <span class="text-white/80">${l.nombre}</span>
            <span class="flex-1 text-white/30 truncate">${l.url}</span>
            <${Button} iconOnly variant="danger" onClick=${() => borrarLLM(l.id)} title="Borrar LLM"><${Icon} name="trash" size=${14} /><//>
          </div>
        `)}
      <//>

      <${Seccion} titulo="Permisos de ejecución">
        <div class="text-[11px] text-white/40 mb-3">Controla qué ocurre cuando una tool sensible requiere aprobación humana. En “Preguntar”, la campana muestra un contador y permite aprobar o bloquear la llamada desde cualquier pestaña de Aurora.</div>
        <${ApprovalModeControl} mode=${approvalMode} onPick=${guardarApprovalMode} />
        ${approvalMode === 'allow' && html`<div class="mt-2 text-[10px] text-amber-300/80">Concedidos omite la confirmación por llamada. Los consentimientos específicos de dominio, como Debug/CDP, siguen siendo independientes.</div>`}
        <div class="mt-4 pt-4 border-t border-aurora-border">
          <div class="text-[11px] text-white/40 mb-3"><strong class="text-aurora-text">Acceso a tus pestañas.</strong> Controla qué pestañas reales del navegador (Outlook, YouTube, etc.) puede tocar Aurora. Su propio workspace siempre está permitido.</div>
          <${UserTabsAccessControl} mode=${userTabAccess} onPick=${guardarUserTabAccess} />
        </div>
        <div class="mt-4 pt-4 border-t border-aurora-border">
          <div class="text-[11px] text-white/40 mb-3"><strong class="text-aurora-text">Atajos del navegador.</strong> Controla qué teclas puede enviar Aurora a la página (flechas, Tab, letras, Ctrl+X…). “Preguntar” sólo deja navegación; los atajos con modificador requieren “Permitir”.</div>
          <${BrowserKeysControl} mode=${browserKeysMode} onPick=${guardarBrowserKeysMode} />
        </div>
        <div class="mt-4 pt-4 border-t border-aurora-border">
          <div class="text-[11px] text-white/40 mb-3"><strong class="text-aurora-text">Debug/CDP.</strong> Controla si aurora.debug.console/network/eval pueden inspeccionar una pestaña sin pedir consentimiento por dominio cada vez.</div>
          <${DebugCdpModeControl} mode=${debugCdpMode} onPick=${guardarDebugCdpMode} />
        </div>
        <${PermisosDominio}
          permisos=${permisosDominio}
          onSet=${guardarPermisoDominio}
          onBorrar=${dominio => guardarPermisoDominio(dominio, '')}
          debugCdpMode=${debugCdpMode}
        />
      <//>

      <${Seccion} titulo="Formato de tools de las AIs">
        <div class="text-[11px] text-white/40 mb-3">
          Cambia solamente cómo la AI expresa una llamada. Todas las variantes terminan en el mismo catálogo, permisos, ejecución y visuales de Aurora.
        </div>
        <div class="text-xs font-semibold text-aurora-text mb-2">LLM local</div>
        <${ToolFormatControl}
          channel="local"
          mode=${localToolFormat}
          onPick=${mode => guardarToolFormat('local', mode)}
        />
        <div class="mt-4 pt-4 border-t border-aurora-border">
          <div class="text-xs font-semibold text-aurora-text mb-2">LLMs de la nube</div>
          <${ToolFormatControl}
            channel="cloud"
            mode=${cloudToolFormat}
            onPick=${mode => guardarToolFormat('cloud', mode)}
          />
        </div>
        <div class="mt-3 text-[10px] text-aurora-text-dim">
          Predeterminado nunca cambia el flujo vigente. JSON/XML son modos experimentales reversibles y se recuerdan por usuario.
        </div>
      <//>

      <${Seccion} titulo="Centro de mando">
        <div class=""><span>Características de Aurora</span>Control por usuario</div>
        <div class="">
          <${CommandToggle}
            enabled=${features.extensionRequired}
            icon="package"
            title="Extensión obligatoria al iniciar"
            detail="Espera la conexión de Aurora Bridge antes de permitir el uso normal."
            onChange=${() => toggleCommandFeature('extensionRequired')}
          />
          <${CommandToggle}
            enabled=${features.cloudSessionAlerts}
            icon="bell"
            title="Avisos de sesiones Cloud"
            detail="Muestra un aviso interno cuando una sesión secundaria termina y espera atención."
            onChange=${() => toggleCommandFeature('cloudSessionAlerts')}
          />
          <${CommandToggle}
            enabled=${features.cloudSessionAutoForward}
            icon="inbox"
            title="Entregar resultados al coordinador"
            detail="Envía en orden los resultados de sesiones secundarias sólo cuando el coordinador está libre. Apagado por defecto."
            onChange=${() => toggleCommandFeature('cloudSessionAutoForward')}
          />
        </div>
      <//>

      <${Seccion} titulo="Add-ons de aihub">
        <div class=""><span>Content scripts opcionales</span>Requiere recargar la tab</div>
        <div class="text-[11px] text-white/40 mb-3">
          El relay de proveedores, Vigilia y el circuito de seguridad son <strong>vitales</strong> y no se apagan — sin ellos los iframes y las tabs no funcionan. Estos add-ons sí:
        </div>
        <div class="text-[10px] text-white/35 uppercase tracking-wide mb-1">Moderados · apagan una herramienta</div>
        <div class="mb-3">
          ${AIHUB_ADDONS.filter(a => a.tier === 'moderado').map(a => html`
            <${CommandToggle}
              key=${a.key}
              enabled=${features[a.key]}
              icon=${a.icon}
              title=${a.title}
              detail=${a.detail}
              onChange=${() => toggleCommandFeature(a.key)}
            />
          `)}
        </div>
        <div class="text-[10px] text-white/35 uppercase tracking-wide mb-1">Especiales · con configuración propia</div>
        <div class="mb-2">
          ${AIHUB_ADDONS.filter(a => a.tier === 'especial').map(a => html`
            <${CommandToggle}
              key=${a.key}
              enabled=${features[a.key]}
              icon=${a.icon}
              title=${a.title}
              detail=${a.detail}
              onChange=${() => toggleCommandFeature(a.key)}
            />
          `)}
        </div>
        ${features.boldGreen && html`
          <div class="mb-3" style="padding:8px 10px;border:1px solid var(--au-border,rgba(255,255,255,.08));border-radius:8px">
            <div class="text-[10px] text-white/40 uppercase tracking-wide mb-2">Color del bold</div>
            <div class="flex flex-wrap items-center gap-1.5">
              ${[
                ['green', 'Verde'],
                ['aurora', 'Color de Aurora'],
                ['custom', 'Personalizado'],
              ].map(([m, label]) => html`
                <${Chip} key=${m} active=${boldMode === m}
                  onClick=${() => aplicarBoldConfig({ mode: m, color: boldColor })}>${label}<//>
              `)}
              ${boldMode === 'custom' && html`
                <input type="color" value=${boldColor}
                  onInput=${e => aplicarBoldConfig({ mode: 'custom', color: e.currentTarget.value })}
                  style="width:34px;height:24px;border:0;background:transparent;cursor:pointer" />
              `}
            </div>
            <div class="text-[10px] text-white/35 mt-1.5">Se aplica en vivo en las tabs de AI. "Color de Aurora" sigue el tema.</div>
          </div>
        `}
        <div class="mb-3" style="padding:8px 10px;border:1px solid var(--au-border,rgba(255,255,255,.08));border-radius:8px">
          <div class="text-[10px] text-white/40 uppercase tracking-wide mb-2">Retardos de Aurora</div>
          ${MSG_TIMING_FIELDS.map(({ field, title, hint }) => {
            const value = clampDelayMs(msgTiming[field]);
            const isPreset = MSG_TIMING_PRESETS.some(p => p.ms === value);
            const showCustom = customTiming.has(field) || !isPreset;
            const marcarCustom = on => setCustomTiming(prev => {
              const next = new Set(prev);
              if (on) next.add(field); else next.delete(field);
              return next;
            });
            return html`
              <div class="mb-2">
                <div class="text-[11px] text-white/55">${title}</div>
                <div class="text-[10px] text-white/35 mb-1">${hint}</div>
                <div class="flex flex-wrap items-center gap-1.5">
                  ${MSG_TIMING_PRESETS.map(p => html`
                    <${Chip} key=${p.ms} active=${!showCustom && value === p.ms}
                      onClick=${() => { marcarCustom(false); aplicarMsgTiming({ ...msgTiming, [field]: p.ms }); }}>${p.label}<//>
                  `)}
                  <${Chip} active=${showCustom}
                    onClick=${() => marcarCustom(true)}>Personalizado<//>
                  ${showCustom && html`<span class="text-[11px] text-white/60 tabular-nums">${Math.round(value / 1000)}s</span>`}
                </div>
                ${showCustom && html`
                  <${AuroraRange} min=${0} max=${60} step=${1} value=${Math.round(value / 1000)}
                    ariaLabel=${`${title} en segundos`}
                    onInput=${e => aplicarMsgTiming({ ...msgTiming, [field]: Number(e.currentTarget.value) * 1000 })} />
                `}
              </div>
            `;
          })}
          <div class="text-[10px] text-white/35 mt-1.5">Son dos retardos distintos. Cada tab puede sobrescribirlos desde su botón ⏱ (columna de Aurora).</div>
        </div>
        <div class="text-[10px] text-white/35 uppercase tracking-wide mb-1">Opcionales · cosméticos o sitios puntuales</div>
        <div class="">
          ${AIHUB_ADDONS.filter(a => a.tier === 'opcional').map(a => html`
            <${CommandToggle}
              key=${a.key}
              enabled=${features[a.key]}
              icon=${a.icon}
              title=${a.title}
              detail=${a.detail}
              onChange=${() => toggleCommandFeature(a.key)}
            />
          `)}
        </div>
      <//>

      <${Seccion} titulo="Labs">
        <div class=""><span>Aurora Labs</span>${labs.length} conectados</div>
        <div class="text-[11px] text-white/40 mb-3">
          Crea o conecta un laboratorio relativo al root de Aurora. Si la carpeta ya existe, Aurora la escanea y la reutiliza sin borrar su contenido. Los componentes visuales viven en <code>ui/lab-components/&lt;lab&gt;/</code> y usan el mismo contrato <code>aurora.component</code> que los oficiales.
        </div>
        <div class="flex flex-wrap items-center gap-2 mb-3">
          <${Input}
            class="flex-1 min-w-[180px]"
            value=${labNombre}
            placeholder="Nombre del laboratorio · ej. deml"
            disabled=${labBusy}
            onInput=${e => setLabNombre(e.currentTarget.value)}
            onKeyDown=${e => { if (e.key === 'Enter') { e.preventDefault(); crearOReutilizarLab(); } }}
          />
          <${Button} variant="primary" disabled=${labBusy || !labNombre.trim()} onClick=${crearOReutilizarLab}>
            <${Icon} name="folder" size=${14} /> Crear / conectar
          <//>
        </div>
        ${labs.length === 0 && html`<div class="text-xs text-white/30 py-2">Todavía no hay Labs registrados.</div>`}
        ${labs.map(lab => html`
          <div key=${lab.name} class="flex flex-wrap items-center gap-2 py-2 border-t border-white/5 text-xs">
            <span class="min-w-0 flex-1">
              <strong class="text-white/80">${lab.name}</strong>
              <small class="block text-[10px] text-white/35 mt-0.5">${lab.path} · ${lab.scan?.files ?? 0} archivos · ${lab.scan?.directories ?? 0} carpetas · UI: ${lab.componentPath}</small>
            </span>
            ${labActivo === lab.name
              ? html`<${Chip} active>Activo<//>`
              : html`<${Chip} disabled=${labBusy} onClick=${() => activarLab(lab.name)}>Usar<//>`}
          </div>
        `)}
        ${labActivo && html`
          <div class="mt-3 pt-3 border-t border-aurora-border">
            <div class="text-[11px] text-white/45 mb-2">Renombrar el Lab activo también renombra su carpeta y su namespace en <code>ui/lab-components/</code>.</div>
            <div class="flex flex-wrap items-center gap-2">
              <${Input}
                class="flex-1 min-w-[180px]"
                value=${labRenombre}
                disabled=${labBusy}
                onInput=${e => setLabRenombre(e.currentTarget.value)}
                onKeyDown=${e => { if (e.key === 'Enter') { e.preventDefault(); renombrarLab(); } }}
              />
              <${Button} disabled=${labBusy || !labRenombre.trim() || labRenombre.trim() === labActivo} onClick=${renombrarLab}>
                <${Icon} name="edit" size=${14} /> Renombrar
              <//>
            </div>
          </div>
        `}
        <div class="mt-3 text-[10px] text-white/30">
          Aurora guarda sólo nombres y rutas relativas. Cada Lab recibe <code>AGENTS.md</code> y <code>aurora-lab.json</code>; los experimentos se ejecutan sobre el runtime dedicado <code>aurora-labs</code>, separado del runtime principal.
        </div>
      <//>

      <${Seccion} titulo="Extensiones importadas">
        <div class=""><span>Registry</span>${extensiones.length} extensiones detectadas</div>
        <${List} layout="grid" class="">
          ${extensiones.length === 0 && html`<div class="text-xs text-white/30">Sin registry de extensiones</div>`}
          ${extensiones.map(ext => {
            const enabled = estadosExt[ext.id]?.enabled === true;
            return html`
              <${ListItem}
                key=${ext.id}
                icon="package"
                name=${ext.id}
                sub=${`${ext.kind} · ${ext.manifest}${ext.dbBridge ? ' · DB' : ''}${ext.uiMode ? ` · ${ext.uiMode}` : ''}`}
                class=${enabled ? 'is-enabled' : ''}
              >
                <span class="">${ext.status}</span>
                <label class="" title=${enabled ? `Desactivar ${ext.id}` : `Activar ${ext.id}`}>
                  <input type="checkbox" checked=${enabled} onChange=${() => toggleExtension(ext)} />
                  <span aria-hidden="true"></span>
                </label>
              <//>
            `;
          })}
        <//>
      <//>

      <${Seccion} titulo="Export / Import">
        <div class="flex flex-wrap gap-2">
          <${Chip} onClick=${exportarJSON}><${Icon} name="download" size=${13} /> Exportar JSON<//>
          <label class="relative">
            <${Chip} onClick=${() => {}}><${Icon} name="upload" size=${13} /> Importar JSON<//>
            <input type="file" accept=".json" class="absolute inset-0 opacity-0 cursor-pointer" onChange=${importarJSON} />
          </label>
        </div>
        <div class="mt-3 pt-3 border-t border-aurora-border">
          <div class="text-[11px] text-white/45 mb-2">Respaldo completo de datos: notas, chats, prompts, historial y ajustes del usuario activo.</div>
          <div class="flex flex-wrap gap-2">
            <${Chip} variant="accent" onClick=${exportarBaseCompleta}><${Icon} name="download" size=${13} /> Descargar respaldo completo<//>
            <label class="relative">
              <${Chip} onClick=${() => {}}><${Icon} name="upload" size=${13} /> Restaurar respaldo completo<//>
              <input type="file" accept="application/json,.json" class="absolute inset-0 opacity-0 cursor-pointer" onChange=${importarBaseCompleta} />
            </label>
          </div>
        </div>
      <//>

      <${Seccion} titulo="Ayuda">
        <div class="text-[11px] text-white/40 mb-3">
          Volvé a ver el mensaje de bienvenida — incluye por qué el login de los proveedores Cloud
          no funciona directo dentro del panel embebido y cómo resolverlo.
        </div>
        <${Chip} onClick=${repetirTutorial}><${Icon} name="info" size=${13} /> Repetir tutorial<//>
      <//>
    </div>
  `;
}
