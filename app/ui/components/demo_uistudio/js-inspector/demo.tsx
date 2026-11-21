// Interactive Hand-made JS Inspector gallery demo. Never calls external APIs.
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { JsInspector, type JsEventInfo } from './JsInspector.tsx';

const EVENTS: JsEventInfo[] = [
  { id: 'send', label: 'Send message', target: 'button#send', event: 'click',
    handler: 'sendMessage()', file: 'app.js', line: 12, steps: ['validateMessage()', 'setState(messages)', 'render()'] },
  { id: 'typing', label: 'Text input', target: 'input#message', event: 'input',
    handler: 'handleInput()', file: 'app.js', line: 5, steps: ['updateDraft()', 'updateSendButton()'] },
];

export function Demo() {
  const [selectedId, setSelectedId] = useState('send');
  const [executions, setExecutions] = useState(0);
  const [sends, setSends] = useState(0);
  const [message, setMessage] = useState('');
  const [log, setLog] = useState('');
  const [request, setRequest] = useState('');
  const test = (id: string) => {
    setSelectedId(id);
    setExecutions(n => n + 1);
    if (id === 'send') {
      setSends(n => n + 1);
      setLog('click → sendMessage() → render()');
    } else {
      setLog('input → handleInput() → updateSendButton()');
    }
  };
  const reset = () => { setExecutions(0); setSends(0); setMessage(''); setLog(''); };
  return <Stack gap={3}>
    <Row align="center" gap={2}>
      <Icon name="fileJs" size={17}/><strong>JavaScript Behavior Inspector</strong>
      <span style={{ color: 'var(--vesper-text-dim)', fontSize: 12 }}>Hand-made · simulated events</span>
    </Row>
    <div className="vesper-js-demo">
      <section><JsInspector events={EVENTS} selectedId={selectedId} onSelect={setSelectedId}
        onTest={test} onReset={reset} executions={executions} output={log} onAsk={setRequest}/></section>
      <section className="vesper-js-demo-stage">
        <Row align="center" gap={2}><Icon name="eye" size={15}/><strong>Interactive preview</strong>
          <Button size="sm" variant="ghost" icon="refresh" onClick={reset}>Reset demo</Button>
        </Row>
        <div className="vesper-js-demo-browser">
          <span style={{ fontSize: 26 }}>✿</span>
          <h2 style={{ margin: 0 }}>Iris Chat</h2>
          <p style={{ margin: 0, fontSize: 13 }}>Type a message or press Send to trigger events.</p>
          <input id="message" aria-label="Demo message" placeholder="Write something..." value={message}
            className={selectedId === 'typing' ? 'is-selected' : ''}
            onFocus={() => setSelectedId('typing')}
            onInput={(e: any) => { setMessage(e.currentTarget.value); test('typing'); }} />
          <button id="send" type="button" className={selectedId === 'send' ? 'is-selected' : ''}
            onClick={() => test('send')}>Send message</button>
          <small>Messages sent: {sends}</small>
        </div>
        <div className="vesper-js-demo-note">
          The flow and counter reflect simulated events. A real host could supply detected listeners,
          source locations and execution traces using the same component props.
        </div>
        {request && <div className="vesper-js-demo-note">
          <strong>Suggested AI request (not sent)</strong><br/>{request}
          <Button size="sm" variant="ghost" icon="close" onClick={() => setRequest('')}>Clear</Button>
        </div>}
      </section>
    </div>
  </Stack>;
}
