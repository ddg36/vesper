'use strict';

(() => {
  const VERSION = '1';
  const STATE_KEY = '__auroraSunoCatalogBridge';
  const NODE_ID = 'aurora-suno-fix-catalog';
  const existing = globalThis[STATE_KEY];
  if (existing?.version === VERSION) {
    existing.refresh?.();
    return;
  }
  try { existing?.cleanup?.(); } catch (_) {}

  const node = document.getElementById(NODE_ID) || document.createElement('script');
  node.id = NODE_ID;
  node.type = 'application/json';
  node.hidden = true;
  node.dataset.page = node.dataset.page || '1';
  if (!node.isConnected) (document.documentElement || document.head || document.body).appendChild(node);

  const state = { version: VERSION, timer: null, busy: false, key: '', updatedAt: 0, refresh: null, cleanup: null };
  globalThis[STATE_KEY] = state;

  const currentProjectId = () => {
    try { return new URL(location.href).searchParams.get('wid') || ''; } catch (_) { return ''; }
  };

  const compactClip = row => {
    const clip = row?.clip || row || {};
    const media = Array.isArray(clip.media_urls) ? clip.media_urls.find(item => /m4a|audio/i.test(String(item?.content_type || ''))) || clip.media_urls[0] : null;
    const duration = Number(clip?.metadata?.duration ?? clip?.duration ?? 0) || null;
    return {
      clipId: String(clip.id || ''),
      title: String(clip.title || 'Suno track'),
      duration,
      audioUrl: String(media?.url || ''),
      imageUrl: String(clip.image_url || clip.image_large_url || ''),
      model: String(clip.major_model_version || clip.model_name || ''),
      createdAt: String(clip.created_at || ''),
      tags: String(clip.display_tags || clip?.metadata?.tags || '').slice(0, 240)
    };
  };

  const refresh = async (force = false) => {
    if (state.busy) return;
    const projectId = currentProjectId();
    if (!projectId) return;
    const page = Math.max(1, Number(node.dataset.page || 1) || 1);
    const key = `${projectId}:${page}`;
    if (!force && key === state.key && Date.now() - state.updatedAt < 20000) return;
    if (!globalThis.Clerk?.session?.getToken) return;
    state.busy = true;
    try {
      const token = await globalThis.Clerk.session.getToken();
      if (!token) return;
      const url = `https://studio-api-prod.suno.com/api/project/${encodeURIComponent(projectId)}?page=${page}`;
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, credentials: 'include' });
      if (!response.ok) throw new Error(`Project catalog ${response.status}`);
      const payload = await response.json();
      const clipCount = Number(payload.clip_count || 0);
      const tracks = (payload.project_clips || []).map(compactClip).filter(track => track.clipId && track.audioUrl);
      const pageCount = Math.max(1, Math.ceil(clipCount / Math.max(1, tracks.length || 20)));
      node.textContent = JSON.stringify({
        projectId: String(payload.id || projectId),
        projectName: String(payload.name || 'Suno project'),
        clipCount,
        page: Number(payload.current_page || page),
        pageCount,
        tracks,
        updatedAt: Date.now()
      });
      node.dataset.loadedPage = String(payload.current_page || page);
      node.dataset.clipCount = String(clipCount);
      node.dataset.projectName = String(payload.name || '');
      node.dataset.error = '';
      state.key = key;
      state.updatedAt = Date.now();
    } catch (error) {
      node.dataset.error = error?.message || String(error);
    } finally {
      state.busy = false;
    }
  };
  state.refresh = refresh;
  state.timer = setInterval(() => { void refresh(false); }, 2500);
  state.cleanup = () => { clearInterval(state.timer); };
  void refresh(true);
})();
