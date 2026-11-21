import { useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { dataUrlOf } from '/ui/components/basics/image/Image.tsx';
import { t } from '../../../../i18n';
import { annotationsVisible, currentVersion, hasAnnotations, visibleVersion, visualStatus, type VisualReference } from '../../scripts/chat/visualReferences.ts';
import './visual-references.css';

export function VisualReferencesPanel({
  refs, error, canReload, localMode, resend, ready, onResend, onReload, onAdd, onBlank, onReplace, onEdit, onRestore,
  onToggle, onToggleAnnotations, onRemove, onRename,
}: {
  refs: VisualReference[]; error: string; canReload: boolean; localMode: boolean; resend: boolean; ready: boolean;
  onResend: (value: boolean) => void;
  onReload: () => void;
  onAdd: (files: FileList | null) => void;
  onBlank: () => void;
  onReplace: (id: string, file: File) => void;
  onEdit: (id: string, purpose: 'annotation' | 'edit') => void;
  onRestore: (id: string, version: number) => void;
  onToggle: (id: string) => void;
  onToggleAnnotations: (id: string) => void;
  onRemove: (id: string) => void;
  onRename: (id: string, name: string) => void;
}) {
  const upload = useRef<HTMLInputElement>(null);
  const replacement = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);
  const [compare, setCompare] = useState<string | null>(null);
  const [showVersions, setShowVersions] = useState<string | null>(null);
  return (
    <section className="vesper-visual-references" aria-label={t('chat.visual.title')}>
      <div className="vesper-visual-toolbar">
        <strong>{t('chat.visual.title')}</strong>
        <span className="vesper-visual-hint">{t(localMode ? 'chat.visual.local_hint' : 'chat.visual.persistent')}</span>
        <span className="vesper-visual-spacer" />
        {localMode && <Button size="sm" variant="outline" icon="refresh" onClick={onReload}>
          {t('chat.visual.sync_now')}
        </Button>}
        <Button size="sm" variant="outline" icon="plus" disabled={!ready}
          onClick={() => upload.current?.click()}>{t('chat.visual.upload')}</Button>
        <Button size="sm" variant="ghost" icon="pencil" disabled={!ready}
          onClick={onBlank}>{t('chat.visual.blank')}</Button>
      </div>
      <input ref={upload} type="file" hidden multiple accept="image/*"
        onChange={e => { onAdd(e.currentTarget.files); e.currentTarget.value = ''; }} />
      <input ref={replacement} type="file" hidden accept="image/*"
        onChange={e => {
          const file = e.currentTarget.files?.[0], id = replacing.current;
          e.currentTarget.value = '';
          if (file && id) onReplace(id, file);
          replacing.current = null;
        }} />
      {error && <div className={canReload ? 'vesper-visual-error' : 'vesper-visual-notice'} role={canReload ? 'alert' : 'status'}>
        {error} {canReload && <Button size="sm" variant="outline" title={t('chat.visual.reload_hint')}
          onClick={onReload}>{t('chat.visual.reload')}</Button>}
      </div>}
      {!ready ? <div className="vesper-visual-empty">{t('chat.visual.loading')}</div>
        : !refs.some(ref => !ref.removed) ? <div className="vesper-visual-empty">{t('chat.visual.empty')}</div>
        : <div className="vesper-visual-items">
          {refs.filter(ref => !ref.removed).map(ref => {
            const current = currentVersion(ref);
            const shown = visibleVersion(ref);
            const original = ref.versions[0];
            const status = visualStatus(ref);
            return (
              <article key={ref.id} className={`vesper-visual-item${ref.active ? '' : ' is-muted'}`}>
                <div className="vesper-visual-images">
                  {compare === ref.id && ref.versions.length > 1 && <div className="vesper-visual-compare">
                    <img src={dataUrlOf(original.image)} alt={t('chat.visual.original')} />
                    <span>{t('chat.visual.original')}</span>
                  </div>}
                  <div className="vesper-visual-compare">
                    <img src={dataUrlOf(shown.image)} alt={ref.name} />
                    {compare === ref.id && <span>{t('chat.visual.current')}</span>}
                  </div>
                </div>
                <div className="vesper-visual-info">
                  <input className="vesper-visual-name" aria-label={t('chat.visual.rename')} defaultValue={ref.name}
                    onBlur={e => { if (e.currentTarget.value !== ref.name) onRename(ref.id, e.currentTarget.value); }}
                    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} />
                  <div className="vesper-visual-details">
                    <span>v{current.number}</span>
                    <span className={`vesper-visual-state is-${status}`}>{t('chat.visual.status_' + status)}</span>
                    {current.size?.w ? <span>{current.size.w}×{current.size.h}</span> : null}
                  </div>
                  <div className="vesper-visual-actions">
                    <Button size="sm" variant="ghost" icon="pencil" onClick={() => onEdit(ref.id, 'annotation')}>
                      {t('chat.visual.annotate')}
                    </Button>
                    <Button size="sm" variant="ghost" icon="brush" onClick={() => onEdit(ref.id, 'edit')}>
                      {t('chat.visual.edit')}
                    </Button>
                    {hasAnnotations(ref) && <Button iconOnly size="sm" variant="ghost"
                      icon={annotationsVisible(ref) ? 'eye' : 'eyeOff'}
                      active={annotationsVisible(ref)}
                      title={t(annotationsVisible(ref) ? 'chat.visual.hide_marks' : 'chat.visual.show_marks')}
                      aria-label={t(annotationsVisible(ref) ? 'chat.visual.hide_marks' : 'chat.visual.show_marks')}
                      onClick={() => onToggleAnnotations(ref.id)} />}
                    <Button iconOnly size="sm" variant="ghost" icon="refresh"
                      title={t('chat.visual.replace')} onClick={() => { replacing.current = ref.id; replacement.current?.click(); }} />
                    {ref.versions.length > 1 && <>
                      <Button iconOnly size="sm" variant="ghost" icon="history"
                        title={t('chat.visual.versions')} onClick={() => setShowVersions(showVersions === ref.id ? null : ref.id)} />
                      <Button iconOnly size="sm" variant="ghost" icon="split"
                        title={t('chat.visual.compare')} active={compare === ref.id}
                        onClick={() => setCompare(compare === ref.id ? null : ref.id)} />
                    </>}
                    <Button iconOnly size="sm" variant="ghost" icon={ref.active ? 'eye' : 'eyeOff'}
                      title={t(ref.active ? 'chat.visual.disable' : 'chat.visual.enable')}
                      onClick={() => onToggle(ref.id)} />
                    <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chat.visual.remove')}
                      onClick={() => onRemove(ref.id)} />
                  </div>
                  {showVersions === ref.id && <div className="vesper-visual-versions">
                    {ref.versions.map(v => (
                      <Button key={v.number} size="sm" variant={v.number === ref.current ? 'primary' : 'outline'}
                        disabled={v.number === ref.current}
                        onClick={() => onRestore(ref.id, v.number)}>
                        v{v.number} · {t('chat.visual.purpose_' + v.purpose)}
                      </Button>
                    ))}
                  </div>}
                </div>
              </article>
            );
          })}
        </div>}
      <div className="vesper-visual-footer">
        <label>
          <input type="checkbox" checked={resend} onChange={e => onResend(e.currentTarget.checked)} />
          {t('chat.visual.resend')}
        </label>
        <span>{t('chat.visual.resend_hint')}</span>
      </div>
    </section>
  );
}
