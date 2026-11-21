const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;

import { getJSON, postJSON, deleteJSON } from '../../../components/shared/api.js';
import { Button } from '../../../components/basics/button/Button.js';
import { Input } from '../../../components/basics/input/Input.js';
import { Textarea } from '../../../components/basics/textarea/Textarea.js';
import { Badge } from '../../../components/basics/badge/Badge.js';
import { Alert, AlertDescription } from '../../../components/basics/alert/Alert.js';

const TEMPLATE_MANIFEST = {
  name: 'forge.mi_herramienta',
  version: '1.0.0',
  description: 'Explica claramente qué capacidad incorpora para AIChat.',
  input_schema: {
    type: 'object',
    properties: { text: { type: 'string', description: 'Texto de entrada' } },
    required: ['text'],
  },
  permissions: [],
  timeout: 15,
  tests: [{ name: 'caso básico', input: { text: 'hola' }, expect: { ok: true, text: 'HOLA' } }],
  docs: 'AIChat debe enviar text y leer text del resultado.',
};

const TEMPLATE_CODE = `import json, sys

args = json.load(sys.stdin)
print(json.dumps({"ok": True, "text": args["text"].upper()}))
`;

const STATUS = {
  draft: ['Borrador', 'outline'],
  tested: ['Tests OK', 'secondary'],
  test_failed: ['Tests fallidos', 'destructive'],
  approved: ['Aprobada', 'default'],
  active: ['Activa', 'default'],
};

function pretty(value) {
  return JSON.stringify(value, null, 2);
}

export function ToolForge() {
  const [packages, setPackages] = useState([]);
  const [manifest, setManifest] = useState(pretty(TEMPLATE_MANIFEST));
  const [code, setCode] = useState(TEMPLATE_CODE);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmations, setConfirmations] = useState({});
  const [runArgs, setRunArgs] = useState({});
  const [runResults, setRunResults] = useState({});
  const [runConfirmations, setRunConfirmations] = useState({});
  const [forgeJob, setForgeJob] = useState(globalThis.__auroraForgeJob || null);
  const [cloudObjective, setCloudObjective] = useState('');

  const refresh = async () => {
    const r = await getJSON('/tools/forge/packages');
    setPackages(r.packages || []);
  };

  useEffect(() => {
    refresh().catch(e => setError(e.message));
    const onJob = event => setForgeJob(event.detail || null);
    const onChanged = () => refresh().catch(e => setError(e.message));
    window.addEventListener('aurora:forge-job', onJob);
    window.addEventListener('aurora:forge-changed', onChanged);
    return () => {
      window.removeEventListener('aurora:forge-job', onJob);
      window.removeEventListener('aurora:forge-changed', onChanged);
    };
  }, []);

  const action = async (key, fn, success) => {
    if (busy) return;
    setBusy(key); setError(''); setNotice('');
    try {
      const r = await fn();
      if (!r?.ok) throw new Error(r?.error || 'La operación falló');
      setNotice(success || 'Operación completada con evidencia.');
      await refresh();
      window.dispatchEvent(new CustomEvent('aurora:forge-changed'));
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  };

  const crear = () => action('create', async () => {
    let parsed;
    try { parsed = JSON.parse(manifest); } catch (e) { throw new Error(`Manifest JSON inválido: ${e.message}`); }
    return postJSON('/tools/forge/drafts', { manifest: parsed, code });
  }, 'Draft inmutable creado. Ahora ejecutá sus tests.');

  const construirCloud = () => action('cloud-build', async () => {
    if (cloudObjective.trim().length < 12) throw new Error('Describe una capacidad verificable con algo más de detalle.');
    return postJSON('/tools/forge_build/run', { arguments: { objective: cloudObjective.trim() } });
  }, 'El Duo Cloud entregó un paquete probado. Revisalo antes de aprobar.');

  const ejecutar = async p => {
    const key = `${p.name}@${p.version}`;
    let args;
    try { args = JSON.parse(runArgs[key] || '{}'); } catch (e) { setError(`Arguments JSON inválido: ${e.message}`); return; }
    setBusy(`run:${key}`); setError('');
    try {
      const protectedRun = !!p.requires_approval;
      const endpoint = protectedRun ? 'approve-run' : 'run';
      const payload = protectedRun
        ? { arguments: args, confirmation: runConfirmations[key] || '' }
        : { arguments: args };
      const r = await postJSON(`/tools/${encodeURIComponent(p.name)}/${endpoint}`, payload);
      setRunResults(v => ({ ...v, [key]: r }));
      if (!r.ok) setError(r.error || 'Ejecución fallida');
    } catch (e) { setError(e.message); }
    finally { setBusy(''); }
  };

  const groups = packages.reduce((acc, p) => ((acc[p.name] ||= []).push(p), acc), {});
  const counts = packages.reduce((acc, p) => ((acc[p.status] = (acc[p.status] || 0) + 1), acc), {});

  return html`
    <div class="flex flex-col gap-4">
      <div class="grid grid-cols-2 md:grid-cols-5 gap-2">
        ${[['Borradores', counts.draft || 0], ['Probadas', counts.tested || 0], ['Fallidas', counts.test_failed || 0], ['Aprobadas', counts.approved || 0], ['Activas', counts.active || 0]].map(([label, n]) => html`
          <div class="rounded-lg px-3 py-2" style="border:1px solid var(--aurora-border);background:var(--aurora-surface-1);">
            <div class="text-[10px]" style="color:var(--aurora-text-dim);">${label}<//><div class="text-lg font-semibold" style="color:var(--aurora-text);">${n}<//>
          </div>`)}
      </div>

      ${error && html`<${Alert} tone="err" icon="warning"><${AlertDescription}>${error}<//><//>`}
      ${notice && html`<${Alert} tone="ok" icon="check"><${AlertDescription}>${notice}<//><//>`}
      ${forgeJob && !['tested', 'error'].includes(forgeJob.state) && html`
        <${Alert} tone="warn">
          <${AlertDescription}>
            <strong>AI local + Duo Cloud construyendo</strong> — ${forgeJob.spec?.objective || 'nueva herramienta'} · ${forgeJob.state}
          <//>
        <//>`}
      ${forgeJob?.state === 'tested' && html`<${Alert} tone="ok" icon="check"><${AlertDescription}>El colectivo Cloud entregó un paquete probado. Revisalo antes de aprobarlo.<//><//>`}
      ${forgeJob?.state === 'error' && html`<${Alert} tone="err" icon="warning"><${AlertDescription}>La construcción Cloud terminó con error: ${forgeJob.result?.error || 'sin paquete probado'}<//><//>`}

      <div class="rounded-xl p-4 flex flex-col gap-2" style="border:1px solid color-mix(in srgb, var(--aurora-accent) 25%, var(--aurora-border));background:color-mix(in srgb, var(--aurora-accent) 6%, var(--aurora-surface-1));">
        <div class="flex items-center gap-2"><span>☁⚒</span><strong class="text-sm" style="color:var(--aurora-text);">AI local + Duo Cloud<//><span class="text-[10px]" style="color:var(--aurora-text-dim);">diseñan, revisan y prueban; vos instalás<//></div>
        <div class="grid md:grid-cols-[1fr_auto] gap-2">
          <${Textarea} className="min-h-16 resize-y" placeholder="Ej. Necesito una herramienta que cuente palabras y líneas de un texto, con casos vacíos y Unicode." value=${cloudObjective} onInput=${e => setCloudObjective(e.target.value)} />
          <${Button} variant="primary" disabled=${!!busy || cloudObjective.trim().length < 12} onClick=${construirCloud}>${busy === 'cloud-build' ? 'Construyendo…' : 'Convocar Duo'}<//>
        </div>
        <span class="text-[10px]" style="color:var(--aurora-text-dim);">Se abren chats nuevos en ambos paneles. El resultado nunca se activa sin tu confirmación exacta.<//>
      </div>

      <details class="rounded-xl" style="border:1px solid var(--aurora-border);background:var(--aurora-surface-1);" open=${packages.length === 0}>
        <summary class="cursor-pointer px-4 py-3 text-sm font-semibold" style="color:var(--aurora-text);">＋ Crear paquete Forge</summary>
        <div class="grid md:grid-cols-2 gap-3 px-4 pb-4">
          <label class="flex flex-col gap-1 text-xs">
            <span style="color:var(--aurora-text-dim);">Manifest, contrato, permisos y tests<//>
            <${Textarea} className="h-80 font-mono resize-y" value=${manifest} onInput=${e => setManifest(e.target.value)} spellcheck="false" />
          </label>
          <label class="flex flex-col gap-1 text-xs">
            <span style="color:var(--aurora-text-dim);">handler.py · JSON stdin → JSON stdout<//>
            <${Textarea} className="h-80 font-mono resize-y" value=${code} onInput=${e => setCode(e.target.value)} spellcheck="false" />
          </label>
          <div class="md:col-span-2 flex items-center gap-2">
            <span class="text-[10px] flex-1" style="color:var(--aurora-text-dim);">El draft no se importa ni activa. Primero se ejecuta aislado en Bubblewrap.<//>
            <${Button} variant="primary" onClick=${crear} disabled=${!!busy}>${busy === 'create' ? 'Creando…' : 'Crear draft'}<//>
          </div>
        </div>
      </details>

      ${Object.keys(groups).length === 0 && html`<div class="py-12 text-center text-sm" style="color:var(--aurora-text-dim);">Aún no hay paquetes. La AI local y el colectivo Cloud podrán construirlos aquí.<//>`}
      ${Object.entries(groups).map(([name, versions]) => html`
        <section class="rounded-xl overflow-hidden" style="border:1px solid var(--aurora-border);background:var(--aurora-surface-1);">
          <div class="px-4 py-3 flex items-center gap-2" style="border-bottom:1px solid var(--aurora-border);">
            <span class="font-mono text-sm font-semibold" style="color:var(--aurora-text);">${name}<//>
            <span class="text-[10px]" style="color:var(--aurora-text-dim);">${versions[0]?.description}<//>
          </div>
          <div class="flex flex-col">
            ${versions.map(p => {
              const key = `${p.name}@${p.version}`;
              const [statusLabel, statusVariant] = STATUS[p.status] || [p.status, 'outline'];
              const report = p.test_report;
              return html`
                <div class="p-4 flex flex-col gap-3" style="border-top:1px solid var(--aurora-divider);">
                  <div class="flex items-center gap-2 flex-wrap">
                    <code class="text-xs" style="color:var(--aurora-text-dim);">v${p.version}<//>
                    <${Badge} variant=${statusVariant}>${statusLabel}<//>
                    <span class="text-[10px]" style="color:var(--aurora-text-dim);">riesgo ${p.risk} · ${p.permissions?.length ? p.permissions.join(', ') : 'sin permisos'}<//>
                    <span class="flex-1"></span>
                    ${!['approved', 'active'].includes(p.status) && html`<${Button} variant="ghost" size="sm" onClick=${() => action(`delete:${key}`, () => deleteJSON(`/tools/forge/packages/${encodeURIComponent(p.name)}/${p.version}`), 'Draft eliminado.')}>Eliminar<//>`}
                    ${!['approved', 'active'].includes(p.status) && html`<${Button} variant="outline" size="sm" onClick=${() => action(`test:${key}`, () => postJSON(`/tools/forge/packages/${encodeURIComponent(p.name)}/${p.version}/test`, {}), 'Todos los tests pasaron.')}>${busy === `test:${key}` ? 'Probando…' : '▶ Tests'}<//>`}
                    ${p.status === 'approved' && html`<${Button} variant="primary" size="sm" onClick=${() => action(`activate:${key}`, () => postJSON(`/tools/forge/packages/${encodeURIComponent(p.name)}/${p.version}/activate`, {}), 'Versión activada y disponible para la AI local.')}>Activar<//>`}
                    ${p.status === 'active' && html`<span class="text-[10px]" style="color:var(--aurora-success,#4ade80);">● La AI local puede usarla ahora<//>`}
                    ${p.status === 'approved' && versions.some(v => v.status === 'active') && html`<${Button} variant="outline" size="sm" onClick=${() => action(`rollback:${key}`, () => postJSON(`/tools/forge/packages/${encodeURIComponent(p.name)}/${p.version}/rollback`, {}), 'Rollback completado.')}>↶ Rollback aquí<//>`}
                  </div>

                  ${report && html`<div class="grid gap-1">
                    ${report.cases.map(c => html`<div class="rounded px-2 py-1 text-[10px] font-mono" style=${c.passed ? 'background:color-mix(in srgb, var(--aurora-success,#4ade80) 10%, transparent);color:var(--aurora-success,#4ade80);' : 'background:color-mix(in srgb, var(--aurora-error,#f87171) 10%, transparent);color:var(--aurora-error,#f87171);'}>${c.passed ? '✓' : '✕'} ${c.name}${c.passed ? '' : ` — ${c.result?.error || 'resultado inesperado'}`}<//>`)}
                  </div>`}

                  ${p.status === 'tested' && html`<div class="flex items-center gap-2">
                    <${Input} className="flex-1 font-mono" placeholder=${`Escribí exactamente ${key}`} value=${confirmations[key] || ''} onInput=${e => setConfirmations(v => ({ ...v, [key]: e.target.value }))} />
                    <${Button} variant="primary" disabled=${confirmations[key] !== key} onClick=${() => action(`approve:${key}`, () => postJSON(`/tools/forge/packages/${encodeURIComponent(p.name)}/${p.version}/approve`, { confirmation: confirmations[key] }), 'Versión aprobada. Todavía falta activarla.')}>Aprobar instalación<//>
                  </div>`}

                  ${p.status === 'active' && html`<div class="grid md:grid-cols-[1fr_auto] gap-2">
                    <${Input} className="font-mono" placeholder='Arguments JSON, ej. {"text":"hola"}' value=${runArgs[key] || ''} onInput=${e => setRunArgs(v => ({ ...v, [key]: e.target.value }))} />
                    <${Button} variant="outline" disabled=${p.requires_approval && runConfirmations[key] !== `RUN ${p.name}`} onClick=${() => ejecutar(p)}>${busy === `run:${key}` ? 'Ejecutando…' : p.requires_approval ? 'Aprobar y ejecutar una vez' : 'Probar activa'}<//>
                    ${p.requires_approval && html`<${Input} className="md:col-span-2 font-mono" placeholder=${`Permiso sensible: escribí RUN ${p.name}`} value=${runConfirmations[key] || ''} onInput=${e => setRunConfirmations(v => ({ ...v, [key]: e.target.value }))} />`}
                    ${runResults[key] && html`<pre class="md:col-span-2 max-h-52 overflow-auto rounded p-2 text-[10px]" style="background:var(--aurora-surface-2);color:var(--aurora-text-muted);">${pretty(runResults[key])}<//>`}
                  </div>`}
                </div>`;
            })}
          </div>
        </section>`)}
    </div>
  `;
}

export default ToolForge;
