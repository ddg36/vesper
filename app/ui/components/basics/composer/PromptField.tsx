import { type ComponentChildren } from 'preact';
import './prompt-composer.css';

/** Compact prompt input with speech/translation actions to its right.
 *  Same action position as PromptComposer, for fields without a Send button. */
export function PromptField({ editor, actions, className = '' }: {
  editor: ComponentChildren;
  actions: ComponentChildren;
  className?: string;
}) {
  return <div className={['vesper-prompt-field', className].filter(Boolean).join(' ')}>
    <div className="vesper-prompt-field-editor">{editor}</div>
    <div className="vesper-prompt-field-actions">{actions}</div>
  </div>;
}
