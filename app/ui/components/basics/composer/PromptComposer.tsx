import { type ComponentChildren } from 'preact';
import { Row } from '../layout/Layout.tsx';
import { Button } from '../button/Button.tsx';
import './prompt-composer.css';

/** Chat composer layout shared by non-agent prompt editors. */
export function PromptComposer({ editor, tools, nearSend, onSend, disabled, sendTitle, status }: {
  editor: ComponentChildren;
  tools: ComponentChildren;
  /** Primary prompt actions right next to Send, as in AI Chat. */
  nearSend?: ComponentChildren;
  onSend: () => void;
  disabled?: boolean;
  sendTitle: string;
  status?: ComponentChildren;
}) {
  return <div className="vesper-prompt-composer">
    <Row gap={1} align="end" className="vesper-prompt-composer-main">
      <div className="vesper-prompt-composer-editor">{editor}</div>
      <Row gap={1} align="end" className="vesper-prompt-composer-primary">
        {nearSend}
        <Button iconOnly icon="send" variant="primary" disabled={disabled} title={sendTitle} aria-label={sendTitle} onClick={onSend} />
      </Row>
    </Row>
    {(tools || status) && <Row gap={1} scroll align="center" className="vesper-prompt-composer-tools">
      {tools}
      {status}
    </Row>}
  </div>;
}
