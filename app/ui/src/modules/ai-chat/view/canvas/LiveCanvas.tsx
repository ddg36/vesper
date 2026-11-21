import { t } from '../../../../i18n';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import type { useCanvas } from '../../scripts/canvas/useCanvas';
import { CanvasPicker } from './CanvasPicker';
import { CanvasView, type CanvasComposerContext } from './CanvasView';

/** The chat's live canvas: the picker while choosing, else the canvas panel. The chat and UI Studio's Canvas mode both draw it. */
export function LiveCanvas({ live, wide, onWide, onClose, onSendToNote, composerDocked = false, onComposerContext, onComposerDraft }: { live: ReturnType<typeof useCanvas>; wide: boolean; onWide: () => void; onClose: () => void; onSendToNote: (markdown: string) => void; composerDocked?: boolean; onComposerContext?: (context: CanvasComposerContext | null) => void; onComposerDraft?: (text: string) => void }) {
  if (live.picker) {
    return (
      <CanvasPicker canvases={live.canvases} onChoose={f => live.choose(f).catch(() => {})} onCreate={n => live.create(n).catch(() => {})} onClose={onClose} />
    );
  }
  // Keep the dock informative while the canvas list/files are loading.
  if (!live.canvas) return <Stack gap={2} grow align="center" justify="center"><Spinner label={t('common.loading')} /></Stack>;
  if (live.canvas.files.length === 0) return <Stack gap={2} grow align="center" justify="center"><TypographyMuted>{t('canvas.empty_file')}</TypographyMuted></Stack>;
  return (
    
      <CanvasView key={live.canvas.folder} title={live.canvas.folder.split('/').pop() ?? ''} files={live.canvas.files}
        composerDocked={composerDocked} onComposerContext={onComposerContext} onComposerDraft={onComposerDraft}
        focus={live.focus} proposals={live.canvas.proposals} notes={live.notes} variants={live.canvas.variants} brief={live.canvas.brief}
        request={live.request} onReply={live.reply} onInstruct={i => live.instruct(i).catch(() => {})} onEdit={live.edit}
        onTake={live.take} onLeave={live.leave} onTakeAll={live.takeAll} onLeaveAll={live.leaveAll}
        onApplyNote={live.dismiss} onIgnoreNote={live.dismiss} onKeepVariant={live.keep} onBrief={live.setBrief} onClose={onClose} onSeen={live.seen} onCanvases={live.showPicker}
        versions={live.canvas.versions.map(v => ({
          id: v.id, time: new Date(v.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          by: t(v.by === 'model' ? 'canvas.by_model' : 'canvas.by_you'), label: v.label, message: v.message, files: live.versionFiles[v.id] ?? [],
        }))}
        onViewVersion={id => live.viewVersion(id).catch(() => {})} onCheckpoint={label => live.checkpoint(label).catch(() => {})}
        onRestore={v => live.restore(v.id).catch(() => {})}
        activity={live.activity && t(`canvas.activity_${live.activity.kind}`, { file: live.activity.file, width: live.activity.width ?? 0 })}
        critiquing={live.critiquing} onCritique={() => live.critique().catch(() => {})} onFixErrors={n => live.fixErrors(n).catch(() => {})}
        maximized={wide} onMaximize={onWide}
        output={live.output} onRun={path => live.run(path).catch(() => {})}
        wish={live.wish} onWish={add => live.answerWish(add ? live.wish.map(file => `- ${t('canvas.keep_line', { file })}`).join('\n') : null).catch(() => {})}
        onSendToNote={path => { const f = live.canvas?.files.find(x => x.path === path); if (f) onSendToNote('```\n' + f.text + '\n```'); }} />
  );
}
