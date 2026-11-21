const html = (...args) => globalThis.html(...args);
const { useState } = globalThis.preactHooks;

import { loadLauncherLogs, registerLauncher, startLauncher, stopLauncher } from '../../scripts/home-data.js';
import { ConfirmDialog } from '../../../../components/shared/confirm-dialog.js';
import { ItemMedia } from '../../../../components/basics/item/Item.js';
import { Button } from '../../../../components/basics/button/Button.js';
import { Input } from '../../../../components/basics/input/Input.js';
import { Card, CardContent } from '../../../../components/basics/card/Card.js';
import { Item, ItemContent, ItemTitle, ItemDescription, ItemActions } from '../../../../components/basics/item/Item.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '../../../../components/basics/empty/Empty.js';
import { Badge } from '../../../../components/basics/badge/Badge.js';

function capabilityIcon(item) {
  if (item.kind === 'workspace') return 'folder';
  if (item.kind === 'runtime') return 'terminal';
  if (item.kind === 'browser') return 'globe';
  if (item.kind === 'service') return item.origin === 'browser' ? 'globe' : 'aurora';
  return 'toolkit';
}

function capabilityDetail(item) {
  const path = item.metadata?.path;
  if (path) return path;
  return item.detail || item.id;
}

export default function LaunchpadModule({ services }) {
  const [adding, setAdding] = useState(false);
  const [logs, setLogs] = useState(null);
  const [discovering, setDiscovering] = useState(false);
  const [form, setForm] = useState({ id: '', name: '', script: 'start.bat', description: '', url: '' });

  const mutate = async work => {
    try { const result = await work(); await services.refreshPersonal(); return result; }
    catch (error) { services.setNotice(error?.message || String(error)); return null; }
  };
  const change = key => event => setForm(current => ({ ...current, [key]: event.currentTarget.value }));
  const submit = async event => {
    event.preventDefault();
    const result = await mutate(() => registerLauncher(form));
    if (!result) return;
    setAdding(false);
    setForm({ id: '', name: '', script: 'start.bat', description: '', url: '' });
  };
  const execute = async (item, action) => {
    const verb = action === 'start' ? 'INICIAR' : 'DETENER';
    const command = item.command?.join(' ') || item.target || item.script;
    const confirmation = await ConfirmDialog.show({
      title: `${verb} ${item.name}`,
      message: `Comando exacto:\n${command}\n\nEscribe ${item.id} para confirmar:`,
      confirmLabel: verb === 'INICIAR' ? 'Iniciar' : 'Detener',
      danger: verb !== 'INICIAR',
      input: {},
    });
    if (confirmation !== item.id) return;
    const result = await mutate(() => action === 'start' ? startLauncher(item.id, confirmation) : stopLauncher(item.id, confirmation));
    if (action === 'start' && result?.url && await ConfirmDialog.show({ title: 'Proceso iniciado', message: '¿Abrir su URL ahora?' })) services.openUrl(result.url, true);
  };
  const refreshDiscovery = async () => {
    setDiscovering(true);
    try { await Promise.all([services.refreshCapabilities?.(), services.refreshBrowser?.()]); }
    finally { setDiscovering(false); }
  };

  const capabilities = (services.capabilities || [])
    .filter(item => ['available', 'degraded'].includes(item.status))
    .filter(item => item.id !== 'local.launchers')
    .slice(0, 10);

  const launchers = services.personal.launchers || [];

  return html`
    <div class="flex flex-col gap-6 w-full max-w-[900px] mx-auto px-6 py-10">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <${ItemMedia} icon="terminal" className="w-[34px] h-[34px]" />
          <div>
            <h1 class="text-lg font-semibold m-0" style="color:var(--aurora-text);">Launchpad<//>
            <p class="text-xs m-0 mt-0.5" style="color:var(--aurora-text-dim);">Lanza recursos explícitos sin convertir Home en otro dashboard.<//>
          <//>
        <//>
        <${Button} variant="outline" size="sm" icon=${adding ? 'close' : 'plus'} onClick=${() => setAdding(value => !value)}>${adding ? 'Cancelar' : 'Agregar'}<//>
      <//>

      ${capabilities.length > 0 && html`
        <${Card} size="sm">
          <${CardContent} className="au-card-content-edge flex flex-col">
            <div class="flex items-center justify-between gap-2 px-1 pb-2">
              <div>
                <strong class="text-xs" style="color:var(--aurora-text);">Disponible en Aurora<//>
                <div class="text-[11px]" style="color:var(--aurora-text-dim);">Detectado bajo demanda por extensión + servidor local<//>
              <//>
              <${Button} variant="ghost" size="sm" icon="refresh" disabled=${discovering} onClick=${refreshDiscovery}>${discovering ? 'Detectando…' : 'Actualizar'}<//>
            <//>
            ${capabilities.map(item => {
              const primary = (item.actions || []).find(action => action.primary) || item.actions?.[0] || null;
              return html`
                <${Item} key=${item.id}>
                  <${ItemMedia} icon=${capabilityIcon(item)} />
                  <${ItemContent}>
                    <${ItemTitle}>${item.title}<//>
                    <${ItemDescription}>${capabilityDetail(item)}<//>
                  <//>
                  <${ItemActions}>
                    <${Badge} variant="outline">${item.origin}<//>
                    ${primary && html`<${Button} variant="ghost" size="sm" title=${primary.label} onClick=${() => services.executeHomeAction?.({ type: 'capability.invoke', capabilityId: item.id, actionId: primary.id, risk: primary.risk })}>${primary.label}<//>`}
                  <//>
                <//>
              `;
            })}
          <//>
        <//>
      `}

      ${adding && html`
        <${Card} size="sm">
          <${CardContent}>
            <form class="flex flex-col gap-2" onSubmit=${submit}>
              <${Input} required value=${form.name} onInput=${change('name')} placeholder="Nombre" />
              <${Input} required pattern="[a-z0-9][a-z0-9_-]{1,47}" value=${form.id} onInput=${change('id')} placeholder="id-del-launcher" />
              <${Input} required value=${form.script} onInput=${change('script')} placeholder="start.bat" />
              <${Input} value=${form.url} onInput=${change('url')} placeholder="URL opcional" />
              <${Input} value=${form.description} onInput=${change('description')} placeholder="Descripción opcional" />
              <${Button} type="submit" variant="primary">Crear launcher<//>
            </form>
          <//>
        <//>
      `}

      <${Card} size="sm">
        <${CardContent} className="au-card-content-edge flex flex-col">
          ${launchers.map(item => html`
            <${Item} key=${item.id}>
              <${Button} variant="ghost" size="sm" iconOnly active=${item.running} icon=${item.running ? 'stop' : 'play'} title=${item.running ? 'Detener' : 'Iniciar'} disabled=${!item.available && !item.running} onClick=${() => execute(item, item.running ? 'stop' : 'start')} />
              <${ItemContent}>
                <${ItemTitle}>${item.name}<//>
                <${ItemDescription}>${item.error || item.description || item.script}<//>
              <//>
              <${ItemActions}>
                <${Button} variant="ghost" size="sm" iconOnly icon="file-text" title="Logs" onClick=${async () => { try { setLogs(await loadLauncherLogs(item.id)); } catch (error) { services.setNotice(error?.message || String(error)); } }} />
              <//>
            <//>
          `)}
          ${!launchers.length && html`
            <${Empty}>
              <${EmptyHeader}>
                <${EmptyMedia} icon="folder" />
                <${EmptyTitle}>Launchpad vacío<//>
                <${EmptyDescription}>Agrega una aplicación, script o workflow cuando lo necesites.<//>
              <//>
            <//>
          `}
        <//>
      <//>

      ${logs && html`
        <${Card} size="sm">
          <${CardContent} className="flex flex-col gap-2">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-xs" style="color:var(--aurora-text);">${logs.id}<//>
              <${Button} variant="ghost" size="sm" iconOnly icon="close" title="Cerrar" onClick=${() => setLogs(null)} />
            <//>
            <small style="color:var(--aurora-text-dim);">${logs.path}<//>
            <pre class="text-[11px] whitespace-pre-wrap" style="color:var(--aurora-text-muted);">${logs.text || 'Sin logs todavía.'}<//>
          <//>
        <//>
      `}
    </div>
  `;
}
