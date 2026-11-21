import { getJSON, putJSON } from '../../../components/shared/api.js';
import { bgRequest } from '../../../components/shared/ext-bridge.js';

const SETTINGS_KEY = 'centro_mando';
export const DEFAULT_FEATURE_FLAGS = Object.freeze({
  extensionRequired: false,
  boldGreen: true,
  cloudSessionAlerts: true,
  cloudSessionAutoForward: false,
  // Off: una sesión cloud/tab es su propio iframe — Aurora espeja ese DOM y
  // el envío tipea ahí. On (Fase 3): el prompt se rutea por el loop agéntico
  // de Pi con un chat de respaldo. El LLM local siempre lo controla Pi; esto
  // sólo afecta a los proveedores de la nube.
  cloudPiConvergence: false,
  ramAligerador: false,
  // Add-ons de aihub: content scripts opcionales que Aurora enciende/apaga.
  addonSteering: true,
  addonProgreso: true,
  addonYtCaptures: true,
  addonYtNoAmbient: true,
  addonVideoDistillerPreview: true,
});

// Flags que además hay que difundir al service worker (viven en tabs fuera
// de esta página: proveedores, YouTube).
export const EXTENSION_BROADCAST_FLAGS = Object.freeze([
  'boldGreen', 'ramAligerador',
  'addonSteering', 'addonProgreso', 'addonYtCaptures', 'addonYtNoAmbient', 'addonVideoDistillerPreview',
]);

const makeSignal = globalThis.preactSignals?.signal || globalThis.signal;
export const commandFeatures = globalThis.__auroraCommandFeatures
  ||= makeSignal({ ...DEFAULT_FEATURE_FLAGS });

function normalize(value) {
  const source = value && typeof value === 'object' ? value : {};
  return Object.fromEntries(Object.keys(DEFAULT_FEATURE_FLAGS)
    .map(key => [key, source[key] === undefined ? DEFAULT_FEATURE_FLAGS[key] : source[key] === true]));
}

function apply(flags) {
  const root = document.documentElement;
  root.dataset.auroraExtensionRequired = flags.extensionRequired ? '1' : '0';
  root.dataset.auroraBoldGreen = flags.boldGreen ? '1' : '0';
  root.dataset.auroraCloudSessionAlerts = flags.cloudSessionAlerts ? '1' : '0';
  root.dataset.auroraCloudSessionAutoForward = flags.cloudSessionAutoForward ? '1' : '0';
  root.dataset.auroraRamAligerador = flags.ramAligerador ? '1' : '0';
  root.dataset.auroraAddonSteering = flags.addonSteering ? '1' : '0';
  root.dataset.auroraAddonProgreso = flags.addonProgreso ? '1' : '0';
  root.dataset.auroraAddonYtCaptures = flags.addonYtCaptures ? '1' : '0';
  root.dataset.auroraAddonYtNoAmbient = flags.addonYtNoAmbient ? '1' : '0';
  root.dataset.auroraAddonVideoDistillerPreview = flags.addonVideoDistillerPreview ? '1' : '0';
}

// El SW cachea los flags de add-ons para difundirlos a las tabs de proveedores.
// Se los EMPUJA desde acá (no los busca él): así la extensión y esta UI usan
// siempre la misma cuenta, y un centro_mando sin escribir no deja todo apagado
// por silencio.
function pushAddonsAlSW(flags) {
  try { bgRequest({ type: 'AURORA_ADDONS_SET', states: { ...flags } }).catch(() => {}); } catch (_) {}
}

export async function loadCommandFeatures() {
  let flags = { ...DEFAULT_FEATURE_FLAGS };
  try {
    const response = await getJSON(`/db/ajustes/${SETTINGS_KEY}`);
    if (response?.valor) flags = normalize(JSON.parse(response.valor));
  } catch (_) {}
  commandFeatures.value = flags;
  apply(flags);
  pushAddonsAlSW(flags);
  return flags;
}

export async function setCommandFeature(key, enabled) {
  if (!Object.hasOwn(DEFAULT_FEATURE_FLAGS, key)) throw new Error(`Característica desconocida: ${key}`);
  const previous = commandFeatures.value;
  const next = { ...previous, [key]: enabled === true };
  commandFeatures.value = next;
  apply(next);
  try {
    await putJSON(`/db/ajustes/${SETTINGS_KEY}`, { valor: JSON.stringify(next) });
    return next;
  } catch (error) {
    commandFeatures.value = previous;
    apply(previous);
    throw error;
  }
}

apply(commandFeatures.value);
