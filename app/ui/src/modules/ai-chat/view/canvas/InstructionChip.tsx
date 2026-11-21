// How an instruction given in the Canvas reads in the chat: a pill with how
// the agent should answer and what it points at, what went with it (a
// picked element, a drawing, a sketch, the person's own edits, thinking,
// the scope lock), then what it asks, whole. The same chat as always,
// anchored (docs/ideas.md § Canvas).
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { SimpleImage } from '/ui/components/basics/image/Image.tsx';
import { t } from '../../../../i18n';
import { linesLabel, nameOf } from '../../scripts/canvas/files';
import { type Instruction, MODE_ICON } from './AskBar';
import './canvas.css';

export function InstructionChip({ instruction }: { instruction: Instruction }) {
  const { path, lines, message, mode, locked, think, pick, sketch, attachment, edited } = instruction;
  return (
    <span class="vesper-canvas-instruction">
      <span class={`vesper-canvas-chip is-${mode}`} title={t(`canvas.mode.${mode}_title`)}>
        <Icon name={MODE_ICON[mode]} size={13} />
        <span class="vesper-canvas-chip-where">{nameOf(path)}{lines ? ` ${linesLabel(lines)}` : ''}</span>
        {locked && <span title={t('canvas.locked')}><Icon name="lock" size={11} /></span>}
        {think && <span title={t('canvas.think_on')}><Icon name="brain" size={12} /></span>}
      </span>
      {pick && <span class="vesper-canvas-chip is-extra"><Icon name="pointer" size={12} />&lt;{pick.tag}&gt;</span>}
      {sketch && sketch.length > 0 && <span class="vesper-canvas-chip is-extra"><Icon name="brush" size={12} />{t('canvas.sketch_strokes', { n: sketch.length })}</span>}
      {attachment && <span class="vesper-canvas-chip is-extra"><SimpleImage src={attachment} alt="" size={20} radius="sm" expandable={true} className="vesper-canvas-thumb" />{t('canvas.attachment')}</span>}
      {edited && edited.length > 0 && <span class="vesper-canvas-chip is-extra"><Icon name="pencil" size={12} />{t('canvas.edited', { files: edited.map(nameOf).join(', ') })}</span>}
      <span class="vesper-canvas-instruction-text">{message}</span>
    </span>
  );
}
