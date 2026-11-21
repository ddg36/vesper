// Hand-made CSS Inspector: only the active component occupies the gallery.
// All preview styles are local; no actual source files are modified.
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CssInspector, type CssVisualStyle } from './CssInspector.tsx';

type Part = 'card' | 'button';
const INITIAL: Record<Part, CssVisualStyle> = {
  card: { background: '#ffffff', color: '#64536e', padding: 24, radius: 16, fontSize: 16 },
  button: { background: '#9875b5', color: '#ffffff', padding: 12, radius: 12, fontSize: 16 },
};
const TARGETS = {
  card: { selector: '.iris-card', file: 'style.css', lines: '8–15', uses: 1 },
  button: { selector: '.iris-card button', file: 'style.css', lines: '17–26', uses: 1 },
};

export function Demo() {
  const [part, setPart] = useState<Part>('button');
  const [styles, setStyles] = useState<Record<Part, CssVisualStyle>>(() => ({ card: { ...INITIAL.card }, button: { ...INITIAL.button } }));
  const [request, setRequest] = useState('');
  const change = (next: CssVisualStyle) => setStyles(old => ({ ...old, [part]: next }));
  const reset = () => setStyles({ card: { ...INITIAL.card }, button: { ...INITIAL.button } });
  const card = styles.card;
  const button = styles.button;
  return <Stack gap={3}>
    <Row align="center" gap={2}>
      <Icon name="palette" size={17}/>
      <strong>CSS Visual Inspector</strong>
      <span style={{ marginLeft: 'auto', color: 'var(--vesper-text-dim)', fontSize: 12 }}>Hand-made · local preview</span>
    </Row>
    <div className="vesper-inspector-demo">
      <section className="vesper-inspector-demo-side">
        <CssInspector target={TARGETS[part]} value={styles[part]} onChange={change}
          onReset={() => change({ ...INITIAL[part] })} onAsk={setRequest}/>
      </section>
      <section className="vesper-inspector-demo-stage">
        <Row align="center" gap={2}>
          <Icon name="eye" size={15}/><strong>Live preview</strong>
          <Button iconOnly size="sm" variant="ghost" icon="refresh" title="Reset preview" onClick={reset}/>
        </Row>
        <div className="vesper-inspector-demo-browser">
          <div title="Select the card" className={part === 'card' ? 'is-selected' : ''}
            onClick={() => setPart('card')}
            style={{ background: card.background, color: card.color, padding: card.padding,
              borderRadius: card.radius, fontSize: card.fontSize, cursor: 'pointer',
              textAlign: 'center', width: '100%', maxWidth: 340,
              boxShadow: '0 10px 30px rgba(57, 24, 70, 0.09)' }}>
            <span style={{ fontSize: '1.8em' }}>✿</span>
            <h2 style={{ margin: '6px 0 9px', fontSize: '1.25em', fontWeight: 600 }}>Iris</h2>
            <p style={{ margin: '0 0 18px', lineHeight: 1.5, fontSize: '.85em' }}>A calm place to begin your day.</p>
            <button type="button" title="Select the button" className={part === 'button' ? 'is-selected' : ''}
              onClick={e => { e.stopPropagation(); setPart('button'); }}
              style={{ border: 0, background: button.background, color: button.color,
                padding: button.padding, borderRadius: button.radius, fontSize: button.fontSize }}>
              Send message
            </button>
          </div>
        </div>
        <div className="vesper-inspector-demo-note">
          <strong>Selected:</strong> {TARGETS[part].selector} — click the card or button to inspect and style that element.
        </div>
        {request && <div className="vesper-inspector-demo-note">
          <strong>AI prompt prepared (not sent):</strong> {request}
          <Button size="sm" variant="ghost" icon="close" onClick={() => setRequest('')}>Clear</Button>
        </div>}
      </section>
    </div>
  </Stack>;
}
