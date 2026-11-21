// Which ComfyUI workflow and checkpoint each kind of chat picture draws with: the kind's own,
// else the general one ("auto": the pictures the chat makes on its own, a fast workflow keeps the
// GPU free). Edit opens it on ComfyUI's canvas, with that kind picked for "Use for chat pictures";
// the whole set goes out and comes back as one .json.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { navigate } from '../../../../navigate';
import { errorText, t } from '../../../../i18n';
import { familyOf, MODES } from '../../scripts/characters/imagine.ts';
import type { Settings } from '../../scripts/characters/useLibrary.ts';

const KINDS = ['', 'auto', ...MODES, 'studio', 'edit'];
const kindName = (k: string) => (k === '' ? t('pics.workflows_all') : k === 'studio' ? t('studio.open') : k === 'auto' ? t('pics.kind_auto') : t(`pics.mode_${k}`));

export function WorkflowsDialog({ settings, onSaved, onClose }: { settings: Settings; onSaved: (next: Settings) => void; onClose: () => void }) {
  const [working, setWorking] = useState('');
  const [said, setSaid] = useState('');
  const s = settings.images;
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => { api<{ models: string[] }>('/ai-chat/images/models').then(r => setModels(r.models), () => {}); }, []);
  const put = (images: Record<string, unknown>) => api<Settings>('/ai-chat/roleplay', { images }, 'PUT').then(onSaved, (e: any) => setSaid(errorText(e?.code ?? String(e))));
  const picked = useRef<HTMLInputElement>(null);
  const exportAll = () => {
    const blob = new Blob([JSON.stringify({ vesper: 'workflows', workflows: s.workflows ?? {}, models: s.models ?? {}, art_models: s.art_models ?? {} }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'vesper-workflows.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importAll = (file: File) => file.text().then(text => {
    const pack = JSON.parse(text);
    if (pack?.vesper !== 'workflows') throw new Error('images.bad_workflow');
    return put({ workflows: pack.workflows ?? {}, models: pack.models ?? {}, art_models: pack.art_models ?? {} }).then(() => setSaid(t('pics.workflows_imported')));
  }).catch((e: any) => setSaid(errorText(e?.code ?? e?.message ?? String(e))));
  const general = s.engine === 'workflow' && s.workflow?.trim() ? t('pics.flow_general_own') : t('pics.flow_general_vesper');
  const edit = (k: string) => {
    setWorking(k);
    api<{ workflow: unknown }>(`/ai-chat/images/workflow${k ? `?mode=${k}` : ''}`)
      .then(r => { navigate({ view: 'comfyui', data: { workflow: r.workflow, name: `vesper · ${kindName(k)}`, mode: k || undefined } }); onClose(); },
        (e: any) => setSaid(errorText(e?.code ?? String(e))))
      .finally(() => setWorking(''));
  };
  const reset = (k: string) => {
    setWorking(k);
    api<Settings>('/ai-chat/roleplay', { images: { workflows: { [k]: null } } }, 'PUT')
      .then(onSaved, (e: any) => setSaid(errorText(e?.code ?? String(e))))
      .finally(() => setWorking(''));
  };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent className="vesper-workflows">
        <DialogHeader>
          <DialogTitle>{t('pics.workflows')}</DialogTitle>
          <DialogDescription>{t('pics.workflows_help')}</DialogDescription>
        </DialogHeader>
        <Stack gap={1}>
          {KINDS.map(k => {
            const own = Boolean(k && s.workflows?.[k]?.trim());
            return (
              <Row key={k || 'all'} gap={2} className="vesper-workflows-row">
                <span>{kindName(k)}</span>
                <Badge variant={own || (!k && s.engine === 'workflow') ? 'default' : 'outline'}>{k ? (own ? t('pics.flow_kind_own') : k === 'edit' ? t('pics.flow_edit_vesper') : t('pics.flow_same')) : general}</Badge>
                <Spacer />
                {/* Its own checkpoint (the backgrounds with another); the editor's model is its own. */}
                {k && k !== 'edit' && models.length > 0 && (
                  <NativeSelect value={s.models?.[k] ?? ''} aria-label={t('pics.kind_model', { kind: kindName(k) })} onChange={(e: any) => put({ models: { [k]: e.currentTarget.value || null } })}>
                    <option value="">{t('pics.kind_model_same')}</option>
                    {models.map(m => { const fam = familyOf(m); return <option key={m} value={m}>{m.slice(m.lastIndexOf('/') + 1)}{fam ? ` · ${fam.family}` : ''}</option>; })}
                  </NativeSelect>
                )}
                {own && <Button size="sm" variant="ghost" icon="undo" disabled={Boolean(working)} onClick={() => reset(k)} title={t('pics.workflows_reset')}>{t('pics.workflows_reset')}</Button>}
                <Button size="sm" variant="outline" icon="externalLink" loading={working === k} disabled={Boolean(working)} onClick={() => edit(k)}>{t('pics.workflows_edit')}</Button>
              </Row>
            );
          })}
          {said && <TypographyMuted>{said}</TypographyMuted>}
        </Stack>
        {/* A card's art picks a checkpoint too (after a kind's own and the card's own). */}
        {models.length > 0 && (
          <Row gap={2} wrap className="vesper-workflows-art">
            {(['anime', 'photo'] as const).map(art => (
              <Row key={art} gap={1} align="center">
                <span>{t(`pics.art_model_${art}`)}</span>
                <NativeSelect value={s.art_models?.[art] ?? ''} aria-label={t(`pics.art_model_${art}`)} onChange={(e: any) => put({ art_models: { [art]: e.currentTarget.value || null } })}>
                  <option value="">{t('pics.kind_model_same')}</option>
                  {models.map(m => { const fam = familyOf(m); return <option key={m} value={m}>{m.slice(m.lastIndexOf('/') + 1)}{fam ? ` · ${fam.family}` : ''}</option>; })}
                </NativeSelect>
              </Row>
            ))}
          </Row>
        )}
        <DialogFooter>
          <Button size="sm" variant="ghost" icon="download" onClick={exportAll}>{t('pics.workflows_export')}</Button>
          <Button size="sm" variant="ghost" icon="upload" onClick={() => picked.current?.click()}>{t('pics.workflows_import')}</Button>
          <input ref={picked} type="file" accept="application/json,.json" hidden onChange={(e: any) => { const f = e.currentTarget.files?.[0]; if (f) importAll(f); e.currentTarget.value = ''; }} />
          <Spacer /><Button variant="primary" onClick={onClose}>{t('common.accept')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
