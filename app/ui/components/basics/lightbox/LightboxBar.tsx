import { Button } from '/ui/components/basics/button/Button.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioItem, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { t } from '/ui/src/i18n.ts';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import './lightbox.css';

/** The image toolbar: each button shows only when it has its handler. The Lightbox floats it over the image;
 *  `inline` lays it out in the flow, for an editor that sits in a page. */
export type CompareMode = 'edited' | 'original' | 'split';

export function LightboxBar({ zoom, onZoomOut, onZoomIn, onRealSize, onFit, onGrid, grid, onSnap, snap, onUndo, canUndo, onRedo, canRedo, onDelete, canDelete, onRotate, onFlip, onCrop, cropActive, onPaint, onSave, saveIcon = 'download', saveTitle = 'Download', saveDisabled,
  onCopy, copyDisabled, compareMode, onCompareMode, compareDisabled, copyStatus,
  onTools, toolsActive, onClose, onPrevious, onNext, mediaIndex, mediaCount, actions, inline = false }: {
  zoom: number; onZoomOut?: () => void; onZoomIn?: () => void; onRealSize?: () => void; onFit?: () => void;
  onGrid?: () => void; grid?: boolean; onSnap?: () => void; snap?: boolean;
  onUndo?: () => void; canUndo?: boolean; onRedo?: () => void; canRedo?: boolean;
  onDelete?: () => void; canDelete?: boolean;
  onRotate?: (turns: 1 | -1) => void; onFlip?: (axis: 'x' | 'y') => void;
  onCrop?: () => void; cropActive?: boolean; onPaint?: () => void;
  onSave?: () => void; saveIcon?: string; saveTitle?: string; saveDisabled?: boolean;
  onCopy?: () => void; copyDisabled?: boolean; copyStatus?: string;
  compareMode?: CompareMode; onCompareMode?: (mode: CompareMode) => void; compareDisabled?: boolean;
  onTools?: () => void; toolsActive?: boolean; onClose?: () => void; inline?: boolean;
  onPrevious?: () => void; onNext?: () => void; mediaIndex?: number; mediaCount?: number;
  actions?: readonly { icon: string; title: string; onClick: () => void }[];
}) {
  return (
    <Row gap={1} scroll={inline} className={['vesper-lightbox-bar', inline && 'is-inline'].filter(Boolean).join(' ')}>
      {onPrevious && <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" title={t('lightbox.previous')} aria-label={t('lightbox.previous')} disabled={mediaIndex === 0} onClick={onPrevious} />}
      {mediaCount !== undefined && mediaIndex !== undefined && <span class="vesper-lightbox-gallery-counter" aria-live="polite">{mediaIndex + 1}/{mediaCount}</span>}
      {onNext && <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t('lightbox.next')} aria-label={t('lightbox.next')} disabled={mediaIndex === (mediaCount ?? 0) - 1} onClick={onNext} />}
      {onZoomOut && <Button iconOnly size="sm" variant="ghost" icon="zoom-out" title="Zoom out (-)" onClick={onZoomOut} />}
      <span class="vesper-lightbox-zoom">{Math.round(zoom * 100)}%</span>
      {onZoomIn && <Button iconOnly size="sm" variant="ghost" icon="zoom-in" title="Zoom in (+)" onClick={onZoomIn} />}
      {onRealSize && <Button iconOnly size="sm" variant="ghost" icon="frame" title="Real size" onClick={onRealSize} />}
      {onFit && <Button iconOnly size="sm" variant="ghost" icon="minimize" title="Fit (0)" onClick={onFit} />}
      {onGrid && <Button iconOnly size="sm" variant="ghost" icon="grid" title="Grid" active={grid} onClick={onGrid} />}
      {onSnap && <Button iconOnly size="sm" variant="ghost" icon="magnet" title="Snap" active={snap} onClick={onSnap} />}
      {onUndo && <Button iconOnly size="sm" variant="ghost" icon="undo" title="Undo" disabled={!canUndo} onClick={onUndo} />}
      {onRedo && <Button iconOnly size="sm" variant="ghost" icon="redo" title="Redo" disabled={!canRedo} onClick={onRedo} />}
      {onDelete && <Button iconOnly size="sm" variant="ghost" icon="trash" title="Delete selection" disabled={!canDelete} onClick={onDelete} />}
      {onCrop && <Button iconOnly size="sm" variant="ghost" icon="crop" title="Crop" active={cropActive} onClick={onCrop} />}
      {onRotate && <Button iconOnly size="sm" variant="ghost" icon="rotate-left" title="Rotate left" onClick={() => onRotate(-1)} />}
      {onRotate && <Button iconOnly size="sm" variant="ghost" icon="rotate-right" title="Rotate right" onClick={() => onRotate(1)} />}
      {onFlip && <Button iconOnly size="sm" variant="ghost" icon="flip-h" title="Mirror horizontally" onClick={() => onFlip('x')} />}
      {onFlip && <Button iconOnly size="sm" variant="ghost" icon="flip-v" title="Mirror vertically" onClick={() => onFlip('y')} />}
      {onPaint && <Button iconOnly size="sm" variant="ghost" icon="brush" title="Paint" onClick={onPaint} />}
      {onSave && <Button iconOnly size="sm" variant="ghost" icon={saveIcon} title={saveTitle} disabled={saveDisabled} onClick={onSave} />}
      {onCopy && <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('lightbox.copy')} aria-label={t('lightbox.copy')} disabled={copyDisabled} onClick={onCopy} />}
      {onCompareMode && <DropdownMenu>
        <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon="split" title={t('lightbox.compare')} aria-label={t('lightbox.compare')} active={compareMode !== 'edited'} disabled={compareDisabled} /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {(['edited', 'original', 'split'] as const).map(mode => (
            <DropdownMenuRadioItem key={mode} checked={compareMode === mode} onClick={() => onCompareMode(mode)}>
              {t(`lightbox.compare.${mode}`)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>}
      {copyStatus && <span class="vesper-lightbox-copy-status" role="status">{copyStatus}</span>}
      {actions?.map((action, i) => <Button key={i} iconOnly size="sm" variant="ghost" icon={action.icon}
        title={action.title} aria-label={action.title} onClick={action.onClick} />)}
      {onTools && <Button iconOnly size="sm" variant="ghost" icon="toolkit" title="Tools" active={toolsActive} onClick={onTools} />}
      {onClose && <Button iconOnly size="sm" variant="ghost" icon="close" title="Close (Esc)" onClick={onClose} />}
    </Row>
  );
}
