const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;

import { getJSON, deleteJSON, BASE, hdrs } from '../../../components/shared/api.js';
import { mcpApprovals, initMcpApprovals, decideMcpApproval } from '../../../components/shared/mcp-approvals.js';
import { runtimeApprovals, runtimeApprovalCapacity, initRuntimeApprovals, decideRuntimeApproval } from '../../../components/shared/runtime-approvals.js';
import { Button, Chip, AutoFitChips, Widget, Icon } from '../../../components/index.js';

function tiempoRel(ts) {
  const s = Math.floor(Date.now() / 1000) - ts;
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function tiempoRestante(entry, nowMs = Date.now()) {
  const expiresAt = Number(entry?.expires_at || 0);
  const seconds = expiresAt ? Math.max(0, expiresAt - Math.floor(nowMs / 1000)) : Math.max(0, Number(entry?.expires_in || 0));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

const ICONO_TIPO = { nav: '🧭', error: '⚠', info: 'ℹ', duo: '⇆', backup: '💾' };

export function NotifCenter({ onClose }) {
  const [tab, setTab] = useState('eventos');
  const [eventos, setEventos] = useState([]);
  const [convs, setConvs] = useState([]);
  const [resumen, setResumen] = useState(null);
  const [approvals, setApprovals] = useState(mcpApprovals.value);
  const [runtimePending, setRuntimePending] = useState(runtimeApprovals.value);
  const [runtimeCapacity, setRuntimeCapacity] = useState(runtimeApprovalCapacity.value);
  const [decidingId, setDecidingId] = useState('');
  const [clock, setClock] = useState(Date.now());
  const approvalCount = approvals.length + runtimePending.length;

  useEffect(() => {
    getJSON('/db/eventos?limit=50').then(setEventos).catch(() => {});
    getJSON('/db/llm/cloud/conversaciones').then(setConvs).catch(() => {});
    getJSON('/db/backup/resumen').then(setResumen).catch(() => {});
    initMcpApprovals();
    initRuntimeApprovals();
    const maybeOpenPermissions = pending => {
      if (pending.length) setTab(current => current === 'eventos' ? 'permisos' : current);
    };
    const offApprovals = mcpApprovals.subscribe(pending => {
      setApprovals(pending);
      maybeOpenPermissions(pending);
    });
    const offRuntimeApprovals = runtimeApprovals.subscribe(pending => {
      setRuntimePending(pending);
      maybeOpenPermissions(pending);
    });
    const offRuntimeCapacity = runtimeApprovalCapacity.subscribe(setRuntimeCapacity);
    const clockTimer = setInterval(() => setClock(Date.now()), 1000);
    return () => {
      offApprovals?.();
      offRuntimeApprovals?.();
      offRuntimeCapacity?.();
      clearInterval(clockTimer);
    };
  }, []);

  const limpiarEventos = async () => {
    await deleteJSON('/db/eventos').catch(() => {});
    setEventos([]);
  };

  const decidirAprobacion = async (approvalId, decision) => {
    setDecidingId(approvalId);
    try {
      await decideMcpApproval(approvalId, decision);
    } finally {
      setDecidingId('');
    }
  };


  const decidirRuntimeAprobacion = async (approvalId, decision) => {
    const key = `runtime:${approvalId}`;
    setDecidingId(key);
    try {
      await decideRuntimeApproval(approvalId, decision);
    } finally {
      setDecidingId('');
    }
  };

  const borrarConv = async (id) => {
    await deleteJSON(`/db/llm/cloud/conversaciones/${id}`).catch(() => {});
    setConvs(cs => cs.filter(c => c.id !== id));
  };

  const descargarBackup = async () => {
    const res = await fetch(BASE + '/db/backup', { headers: hdrs() });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aurora-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return html`
    <div class="fixed inset-0 z-[9400] bg-black/50 flex justify-end" onClick=${e => e.target === e.currentTarget && onClose()}>
      <div class="w-[min(400px,95vw)] h-full bg-aurora-surface border-l border-aurora-border flex flex-col">
        <div class="flex items-center gap-2 px-3 py-2 border-b border-white/10">
          <span class="text-sm font-semibold flex-1">🔔 Centro</span>
          <${Button} iconOnly onClick=${onClose} title="Cerrar">✕<//>
        </div>

        <${AutoFitChips} class="px-2 py-1.5 border-b border-white/10">
          <${Chip} active=${tab === 'permisos'} variant=${approvalCount ? 'accent' : 'default'} onClick=${() => setTab('permisos')}>Permisos${approvalCount ? ` · ${approvalCount}` : ''}<//>
          <${Chip} active=${tab === 'eventos'} onClick=${() => setTab('eventos')}>Eventos<//>
          <${Chip} active=${tab === 'cloud'} onClick=${() => setTab('cloud')}>Cloud history<//>
          <${Chip} active=${tab === 'backup'} onClick=${() => setTab('backup')}>Backup<//>
        <//>

        <div class="flex-1 overflow-y-auto">
          ${tab === 'permisos' && html`
            <div class="p-2">
              <div class="text-[11px] text-white/40 px-2 pb-2">Decisiones humanas pendientes del Runtime y de clientes MCP. Las aprobaciones del Runtime expiran automáticamente.</div>

              <div class="flex items-center gap-2 px-2 pt-1 pb-2">
                <span class="text-[10px] uppercase tracking-[.14em] text-white/35">Runtime</span>
                <span class="text-[10px] text-white/25">${Number(runtimeCapacity?.active || 0)}/${Number(runtimeCapacity?.max || 32)} activas · ${runtimePending.length} pendientes</span>
              </div>
              ${runtimePending.length === 0 && html`<div class="text-white/25 text-xs px-2 pb-3">Sin decisiones del Runtime.</div>`}
              ${runtimePending.map(a => {
                const key = `runtime:${a.id}`;
                const busy = decidingId === key;
                return html`
                  <div class="mb-2">
                    <${Widget}
                      key=${key}
                      tone="accent"
                      icon=${html`<span class="text-sm">›_</span>`}
                      title=${a.action || 'runtime'}
                      subtitle=${`${a.reason || 'Requiere aprobación'} · vence en ${tiempoRestante(a, clock)}`}
                      actions=${html`
                        <${Button} size="sm" variant="primary" disabled=${busy} onClick=${() => decidirRuntimeAprobacion(a.id, 'approve')}>${busy ? 'Ejecutando…' : 'Aprobar'}<//>
                        <${Button} size="sm" variant="danger" disabled=${busy} onClick=${() => decidirRuntimeAprobacion(a.id, 'deny')}>Denegar<//>
                      `}
                    />
                  </div>
                `;
              })}

              <div class="flex items-center gap-2 px-2 pt-2 pb-2 border-t border-white/5">
                <span class="text-[10px] uppercase tracking-[.14em] text-white/35">MCP</span>
                <span class="text-[10px] text-white/25">${approvals.length}</span>
              </div>
              ${approvals.length === 0 && html`<div class="text-white/25 text-xs px-2 pb-3">Sin permisos MCP pendientes.</div>`}
              ${approvals.map(a => html`
                <div class="mb-2">
                  <${Widget}
                    key=${`mcp:${a.id}`}
                    tone="accent"
                    icon=${html`<${Icon} name="toolkit" size=${16}/>`}
                    title=${a.tool}
                    subtitle=${JSON.stringify(a.arguments || {}).slice(0, 320)}
                    actions=${html`
                      <${Button} size="sm" variant="primary" disabled=${decidingId === a.id} onClick=${() => decidirAprobacion(a.id, 'allow')}>Aprobar<//>
                      <${Button} size="sm" variant="danger" disabled=${decidingId === a.id} onClick=${() => decidirAprobacion(a.id, 'deny')}>Bloquear<//>
                    `}
                  />
                </div>
              `)}

              ${approvalCount === 0 && html`<div class="text-white/30 text-sm text-center py-5">Sin permisos pendientes</div>`}
            </div>
          `}

          ${tab === 'eventos' && html`
            <div class="p-2">
              ${eventos.length > 0 && html`
                <${Chip} class="mb-2" onClick=${limpiarEventos}>Limpiar todo<//>
              `}
              ${eventos.length === 0 && html`<div class="text-white/30 text-sm text-center">Sin eventos</div>`}
              ${eventos.map(e => html`
                <div key=${e.id} class="flex items-start gap-2 px-2 py-1.5 rounded hover:bg-white/5 text-xs">
                  <span>${ICONO_TIPO[e.tipo] || '·'}</span>
                  <div class="flex-1 min-w-0">
                    <div class="text-white/80 truncate">${e.mensaje}</div>
                    <div class="text-[10px] text-white/30">${e.tipo}${e.origen ? ` · ${e.origen}` : ''}</div>
                  </div>
                  <span class="text-[10px] text-white/25">${tiempoRel(e.creado_en)}</span>
                </div>
              `)}
            </div>
          `}

          ${tab === 'cloud' && html`
            <div class="p-2">
              ${convs.length === 0 && html`<div class="text-white/30 text-sm text-center">Sin conversaciones capturadas</div>`}
              ${convs.map(c => html`
                <div key=${c.id} class="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-white/5 text-xs">
                  <div class="flex-1 min-w-0 cursor-pointer" title="Abrir en AIChat Cloud"
                    onClick=${() => { window.dispatchEvent(new CustomEvent('aurora:cloud-open-url', { detail: { url: c.url, aiId: c.llm } })); onClose?.(); }}>
                    <div class="text-white/80 truncate">${c.titulo || c.url || '(sin título)'}</div>
                    <div class="text-[10px] text-white/30">${c.llm} · ${tiempoRel(c.capturado_en)}</div>
                  </div>
                  ${c.url && html`<a href=${c.url} target="_blank" class="text-white/40 hover:text-white" title="Abrir en pestaña nueva" onClick=${e => e.stopPropagation()}>↗</a>`}
                  <${Button} iconOnly variant="danger" onClick=${e => { e.stopPropagation(); borrarConv(c.id); }} title="Borrar">🗑<//>
                </div>
              `)}
            </div>
          `}

          ${tab === 'backup' && html`
            <div class="p-3 flex flex-col gap-3">
              <p class="text-xs text-white/50">Exportá todos tus datos (chats, prompts, wiki, ajustes, cloud, etc.) a un archivo JSON.</p>
              ${resumen && html`
                <div class="grid grid-cols-2 gap-1.5 text-xs">
                  ${Object.entries(resumen.conteos || {}).map(([k, v]) => html`
                    <div key=${k} class="flex justify-between bg-white/5 rounded px-2 py-1">
                      <span class="text-white/50">${k}</span><span class="text-white/80">${v}</span>
                    </div>
                  `)}
                </div>
              `}
              <${Chip} variant="accent" onClick=${descargarBackup}>💾 Descargar backup completo<//>
            </div>
          `}
        </div>
      </div>
    </div>
  `;
}

export default NotifCenter;
