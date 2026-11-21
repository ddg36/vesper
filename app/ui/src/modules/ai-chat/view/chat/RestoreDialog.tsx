// Going back to one of the person's messages, Roo Code's way: what the
// folder would lose or get back (the files since that message's checkpoint),
// then the conversation only, or the conversation and the files. From the
// restore button alone: the files only. The diff shows unified or side by
// side (now | what comes back), and parts of it (hunks) can go back alone.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyList, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { errorText, t } from '../../../../i18n';
import { type Change, type DiffFile, parseDiff, readableDiff, sideBySide, tally } from '../../scripts/chat/checkpoints';
import { Console } from '/ui/components/basics/console/Console.tsx';
// Its width rule lives with the chat's styles; shown elsewhere too (UI Studio's demo).
import './chat.css';

const SHOWN = 12;
const MARK: Record<string, string> = { A: '−', M: '↺', D: '+' };
type Picked = Record<string, number[]>;

/** The diff side by side, file by file; with `pick`, a checkbox on each hunk. */
export function SplitDiff({ files, picked, onPick }: { files: DiffFile[]; picked?: Picked; onPick?: (path: string, hunk: number, on: boolean) => void }) {
  return (
    <div class="vesper-split-diff">
      {files.map(f => (
        <div key={f.path}>
          <div class="vesper-split-file">── {f.path}{f.binary ? ` ${t('chat.restore_binary')}` : ''}</div>
          {f.hunks.map((h, i) => (
            <div key={i} class={['vesper-split-hunk', picked?.[f.path]?.includes(i) && 'is-picked'].filter(Boolean).join(' ')}>
              <Row gap={2} className="vesper-split-head">
                {onPick && <Checkbox checked={!!picked?.[f.path]?.includes(i)} onCheckedChange={(on: boolean) => onPick(f.path, i, on)} aria-label={t('chat.restore_pick_hunk', { n: i + 1, path: f.path })} />}
                <span>{h.header}</span>
              </Row>
              {sideBySide(h).map((r, j) => (
                <div key={j} class={`vesper-split-row is-${r.kind}`}>
                  <code class={r.kind === 'change' && r.now !== undefined ? 'is-gone' : ''}>{r.now ?? ''}</code>
                  <code class={r.kind === 'change' && r.then !== undefined ? 'is-back' : ''}>{r.then ?? ''}</code>
                </div>
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** `back`: the person is going back (edit / fork) and may take the files along; else only the files
 *  (a message's folder, or one tool's file: `title` says which). `onHunks`: some parts of the diff alone. */
export function RestoreDialog({ load, loadDiff, back, title, onFiles, onHunks, onChatOnly, onClose }: {
  load: () => Promise<Change[]>; loadDiff?: () => Promise<string>; back: boolean; title?: string; onFiles: () => Promise<unknown>;
  onHunks?: (hunks: Picked) => Promise<unknown>; onChatOnly: () => void; onClose: () => void;
}) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // The change itself, to decide with it in view: `-` what the files lose, `+` what comes back.
  const [raw, setRaw] = useState('');
  const [split, setSplit] = useState(() => innerWidth > 900);
  const [parts, setParts] = useState(false);
  const [picked, setPicked] = useState<Picked>({});
  useEffect(() => { load().then(setChanges, (e: any) => setError(e?.code ?? String(e))); loadDiff?.().then(setRaw, () => {}); }, []);
  const n = changes && tally(changes);
  const files = parseDiff(raw);
  const count = Object.values(picked).reduce((sum, hunks) => sum + hunks.length, 0);
  const pick = (path: string, hunk: number, on: boolean) =>
    setPicked(p => ({ ...p, [path]: on ? [...(p[path] ?? []), hunk] : (p[path] ?? []).filter(h => h !== hunk) }));
  const run = (work: () => Promise<unknown>) => { setBusy(true); work().catch((e: any) => { setError(e?.code ?? String(e)); setBusy(false); }); };
  return (
    <DialogContent open onOpenChange={onClose} className={raw ? 'vesper-restore-dialog' : ''}>
      <DialogHeader><DialogTitle>{title ?? t(back ? 'chat.back_title' : 'chat.restore_title')}</DialogTitle></DialogHeader>
      <Stack gap={2}>
        {!changes && !error && <Spinner size={16} />}
        {error && <TypographyMuted>{errorText(error)}</TypographyMuted>}
        {n && (changes!.length === 0
          ? <TypographyMuted>{t(back ? 'chat.restore_none' : 'chat.restore_nothing')}</TypographyMuted>
          : <>
            <TypographyMuted>{[n.changed && t('chat.restore_changed', { count: n.changed }), n.removed && t('chat.restore_removed', { count: n.removed }), n.returned && t('chat.restore_returned', { count: n.returned })].filter(Boolean).join(' · ')}</TypographyMuted>
            <TypographyList>
              {changes!.slice(0, SHOWN).map(c => <li key={c.path}><code>{MARK[c.status] ?? c.status} {c.path}</code></li>)}
              {changes!.length > SHOWN && <li>{t('chat.restore_more', { count: changes!.length - SHOWN })}</li>}
            </TypographyList>
            {raw && (
              <Row gap={2}>
                <TypographyMuted>{t('chat.restore_diff_title')}</TypographyMuted>
                <Spacer />
                {onHunks && files.some(f => f.hunks.length) && (
                  <Toggle size="sm" variant="outline" pressed={parts} onPressedChange={(on: boolean) => { setParts(on); if (on) setSplit(true); else setPicked({}); }}>{t('chat.restore_parts')}</Toggle>
                )}
                <ToggleGroup value={split ? 'split' : 'unified'} onValueChange={(v: string | null) => v && setSplit(v === 'split')}>
                  <ToggleGroupItem value="unified">{t('chat.restore_unified')}</ToggleGroupItem>
                  <ToggleGroupItem value="split">{t('chat.restore_split')}</ToggleGroupItem>
                </ToggleGroup>
              </Row>
            )}
            {raw && (split
              ? <SplitDiff files={files} picked={parts ? picked : undefined} onPick={parts ? pick : undefined} />
              : <Console variant="window" title={t('chat.restore_diff_title')} output={readableDiff(raw)} outputLang="diff" copyLabel={t('chat.code_copy')} copiedLabel={t('chat.code_copied')} />)}
          </>)}
      </Stack>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        {back && <Button variant="outline" disabled={busy} onClick={onChatOnly}>{t('chat.restore_only_chat')}</Button>}
        {parts && onHunks
          ? <Button icon="history" disabled={busy || !count} onClick={() => run(() => onHunks(picked))}>{t('chat.restore_parts_do', { count })}</Button>
          : !!changes?.length && <Button icon="history" disabled={busy} onClick={() => run(onFiles)}>{t(back ? 'chat.restore_with_files' : 'chat.restore_do')}</Button>}
      </DialogFooter>
    </DialogContent>
  );
}
