import { signal } from '../../store.js';
import { getJSON, putJSON } from '../shared/api.js';

export const ASSISTANT_IDENTITY_KEY = 'assistant_identity_v1';
export const DEFAULT_ASSISTANT_IDENTITY = Object.freeze({
  name: 'Asistente',
  avatar: null,
});

function normalizeIdentity(value) {
  const source = value && typeof value === 'object' ? value : {};
  const name = String(source.name || '').trim().replace(/\s+/g, ' ').slice(0, 40)
    || DEFAULT_ASSISTANT_IDENTITY.name;
  const avatar = typeof source.avatar === 'string' && /^data:image\/(?:png|jpe?g|webp);base64,/i.test(source.avatar)
    ? source.avatar
    : null;
  return Object.freeze({ name, avatar });
}

export const assistantIdentity = signal(DEFAULT_ASSISTANT_IDENTITY);

let loadPromise = null;
export function loadAssistantIdentity({ force = false } = {}) {
  if (loadPromise && !force) return loadPromise;
  loadPromise = getJSON(`/db/ajustes/${ASSISTANT_IDENTITY_KEY}`)
    .then(result => {
      let stored = null;
      try { stored = result?.valor ? JSON.parse(result.valor) : null; } catch (_) {}
      assistantIdentity.value = normalizeIdentity(stored);
      return assistantIdentity.value;
    })
    .catch(() => assistantIdentity.value)
    .finally(() => { loadPromise = null; });
  return loadPromise;
}

export async function saveAssistantIdentity(value) {
  const normalized = normalizeIdentity(value);
  await putJSON(`/db/ajustes/${ASSISTANT_IDENTITY_KEY}`, { valor: JSON.stringify(normalized) });
  assistantIdentity.value = normalized;
  return normalized;
}

export async function avatarFileToDataUrl(file, { size = 320, maxBytes = 512 * 1024 } = {}) {
  if (!file || !/^image\/(?:png|jpe?g|webp)$/i.test(file.type || '')) {
    throw new Error('Usa una imagen PNG, JPG o WebP.');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d', { alpha: true });
    const scale = Math.max(size / bitmap.width, size / bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    context.clearRect(0, 0, size, size);
    context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.86));
    if (!blob) throw new Error('No se pudo preparar el avatar.');
    if (blob.size > maxBytes) throw new Error('El avatar sigue siendo demasiado grande.');
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('No se pudo leer el avatar.'));
      reader.readAsDataURL(blob);
    });
  } finally {
    bitmap.close?.();
  }
}

loadAssistantIdentity();
