export const HOME_SURFACE_CHANNEL = 'aurora-home-control-center-surfaces-v1';

function randomSurfaceId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `home-surface:${uuid || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`}`;
}

export function createHomeSurfaceCoordinator({
  instanceManager,
  channelFactory = name => typeof globalThis.BroadcastChannel === 'function' ? new globalThis.BroadcastChannel(name) : null,
  windowRef = globalThis,
  documentRef = globalThis.document,
  surfaceId = randomSurfaceId(),
} = {}) {
  if (!instanceManager?.get) throw new TypeError('SurfaceCoordinator requiere InstanceManager');
  const channel = channelFactory?.(HOME_SURFACE_CHANNEL) || null;
  const peers = new Map();
  let current = null;
  let disposed = false;

  const visible = () => documentRef?.visibilityState !== 'hidden';
  const post = (type, payload = {}) => {
    if (disposed) return;
    try { channel?.postMessage?.({ type, surfaceId, ts: Date.now(), ...payload }); } catch (_) {}
  };

  const apply = instanceId => {
    const id = String(instanceId || '');
    if (!id || !instanceManager.get(id)) return;
    const presences = [];
    if (current?.instanceId === id) presences.push({ visible: visible() });
    for (const peer of peers.values()) if (peer.instanceId === id) presences.push(peer);
    const anyVisible = presences.some(item => item.visible === true);
    const record = instanceManager.get(id);
    if (!record) return;
    if (anyVisible && record.status !== 'ready') instanceManager.focus(id);
    else if (presences.length && !anyVisible && record.status !== 'background') instanceManager.background(id);
    else if (!presences.length && record.status !== 'suspended') instanceManager.suspend(id);
  };

  const announce = type => {
    if (!current) return;
    post(type, { ...current, visible: visible() });
    apply(current.instanceId);
  };

  const onMessage = event => {
    const data = event?.data;
    if (!data || data.surfaceId === surfaceId) return;
    const remoteId = String(data.surfaceId || '');
    if (!remoteId) return;
    if (data.type === 'hello') {
      if (current) post('presence', { ...current, visible: visible() });
      return;
    }
    if (data.type === 'detach') {
      const previous = peers.get(remoteId);
      peers.delete(remoteId);
      if (previous?.instanceId) apply(previous.instanceId);
      return;
    }
    if (!['presence', 'focus', 'background'].includes(data.type)) return;
    const previous = peers.get(remoteId);
    const next = {
      instanceId: String(data.instanceId || ''),
      moduleId: String(data.moduleId || ''),
      visible: data.type === 'focus' ? true : data.type === 'background' ? false : data.visible === true,
    };
    peers.set(remoteId, next);
    if (previous?.instanceId && previous.instanceId !== next.instanceId) apply(previous.instanceId);
    if (next.instanceId) apply(next.instanceId);
  };

  const onVisibility = () => announce(visible() ? 'focus' : 'background');
  const onFocus = () => { if (visible()) announce('focus'); };
  const onBlur = () => announce('background');
  const onPageHide = () => {
    const oldId = current?.instanceId || '';
    if (current) post('detach', { ...current });
    current = null;
    if (oldId) apply(oldId);
  };

  if (channel) channel.onmessage = onMessage;
  documentRef?.addEventListener?.('visibilitychange', onVisibility);
  windowRef?.addEventListener?.('focus', onFocus);
  windowRef?.addEventListener?.('blur', onBlur);
  windowRef?.addEventListener?.('pagehide', onPageHide);
  post('hello');

  return Object.freeze({
    surfaceId,
    mount(instance) {
      if (disposed || !instance?.id) return null;
      const next = { instanceId: String(instance.id), moduleId: String(instance.moduleId || '') };
      if (current?.instanceId && current.instanceId !== next.instanceId) {
        post('detach', { ...current });
        const oldId = current.instanceId;
        current = next;
        apply(oldId);
      } else current = next;
      announce(visible() ? 'focus' : 'background');
      return { ...current };
    },
    current() { return current ? { ...current } : null; },
    peers() { return [...peers.entries()].map(([id, data]) => ({ surfaceId: id, ...data })); },
    dispose() {
      if (disposed) return;
      const oldId = current?.instanceId || '';
      if (current) post('detach', { ...current });
      current = null;
      if (oldId) apply(oldId);
      peers.clear();
      disposed = true;
      documentRef?.removeEventListener?.('visibilitychange', onVisibility);
      windowRef?.removeEventListener?.('focus', onFocus);
      windowRef?.removeEventListener?.('blur', onBlur);
      windowRef?.removeEventListener?.('pagehide', onPageHide);
      try { channel?.close?.(); } catch (_) {}
    },
  });
}
