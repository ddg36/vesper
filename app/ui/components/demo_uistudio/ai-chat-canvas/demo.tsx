import { useState } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { SimpleImage } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { Message, MessageHeader } from '/ui/components/basics/message/Message.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import type { CanvasFile } from '/ui/src/modules/ai-chat/scripts/canvas/files.ts';
import { leaveChange, takeChange } from '/ui/src/modules/ai-chat/scripts/canvas/suggest.ts';
import { CanvasView, type CanvasRequest, type ConsoleLine, type Instruction, type Note, type Proposal, type Variant, type Version } from '/ui/src/modules/ai-chat/view/canvas/CanvasView.tsx';
import { InstructionChip } from '/ui/src/modules/ai-chat/view/canvas/InstructionChip.tsx';

// Every screen of the Canvas with fixtures (visual phase): pick a canvas and
// the scenes (what the agent is doing), and talk to it from the chat beside
// it — which is also its time machine: click one of Pi's messages to see
// the canvas as it was then.
const DIR = '.vesper/canvas/moonleaf/';

const HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Moonleaf Tea</title>
  <link rel="stylesheet" href="landing.css">
</head>
<body>
  <header class="top">
    <span class="logo">☾ Moonleaf</span>
    <nav><a href="#teas">Teas</a><a href="#ritual">Ritual</a><a href="#visit">Visit</a></nav>
  </header>
  <main>
    <section class="hero">
      <h1>Tea that tastes like midnight.</h1>
      <p>Small-batch blends, steeped slow, delivered before the kettle cools.</p>
      <button id="order">Order a tin</button>
      <p id="count" class="count"></p>
    </section>
    <section id="teas" class="cards">
      <article><h2>Night Jasmine</h2><p>Floral, soft, a little secret.</p></article>
      <article><h2>Ember Oolong</h2><p>Roasted, with a warm finish.</p></article>
      <article><h2>Silver Mint</h2><p>Cool, bright, wide awake.</p></article>
    </section>
  </main>
  <script src="landing.js"></script>
</body>
</html>
`;

const css = (header: string, button: string) => `:root { --ink: #1d1b2f; --moon: #f4efe6; --glow: #b69cff; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; color: var(--ink); background: var(--moon); }

.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 28px 48px;
${header}
}
.logo { font-weight: 700; letter-spacing: .04em; }
nav a { color: inherit; margin-left: 24px; text-decoration: none; opacity: .8; }

.hero { padding: 72px 48px 56px; text-align: center; background: radial-gradient(circle at 50% 0, #d9ccff, var(--moon) 70%); }
.hero h1 { font-size: clamp(2rem, 5vw, 3.4rem); margin: 0 0 12px; }
.hero p { max-width: 36ch; margin: 0 auto 28px; line-height: 1.5; }
${button}
#order:hover { background: #3a3561; }
.count { min-height: 1.5em; margin-top: 14px; opacity: .7; }

.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; padding: 0 48px 64px; }
.cards article { padding: 24px; border-radius: 18px; background: #fff; box-shadow: 0 10px 30px -18px var(--glow); }
.cards h2 { margin: 0 0 6px; font-size: 1.15rem; }
`;
const BUTTON = '#order { padding: 14px 28px; border: 0; border-radius: 999px; background: var(--ink); color: var(--moon); font-size: 1rem; cursor: pointer; }';
const CSS_V1 = css('  background: var(--moon);\n  color: var(--ink);\n  border-bottom: 1px solid #0001;', BUTTON);
const CSS = css('  background: var(--ink);\n  color: var(--moon);', BUTTON);
const JS = `const button = document.getElementById('order');
const count = document.getElementById('count');
let tins = 0;

button.addEventListener('click', () => {
  tins += 1;
  count.textContent = tins === 1 ? '1 tin in your basket' : tins + ' tins in your basket';
  console.log('basket', tins);
});
`;
const page = (c: string): CanvasFile[] => [
  { path: `${DIR}landing.html`, text: HTML },
  { path: `${DIR}landing.css`, text: c },
  { path: `${DIR}landing.js`, text: JS },
];
const LANDING = page(CSS).map(f => (f.path.endsWith('.css') ? { ...f, changed: true } : f));

// Suggest mode: a sticky header, a softer hover, rounder cards.
const PROPOSED = CSS
  .replace('  padding: 28px 48px;\n', '  padding: 20px 40px;\n  position: sticky;\n  top: 0;\n')
  .replace('#order:hover { background: #3a3561; }', '#order:hover { background: #4b3f86; box-shadow: 0 0 0 6px #b69cff55; }')
  .replace('border-radius: 18px; background: #fff;', 'border-radius: 24px; background: #fff;');

const VARIANTS: Variant[] = [
  { id: 'a', label: 'A', note: 'Violet night', files: page(css('  background: linear-gradient(90deg, #2a1f4d, #3b2a6b);\n  color: var(--moon);', BUTTON.replace('background: var(--ink)', 'background: #6d4fd8'))) },
  { id: 'b', label: 'B', note: 'Warm cream', files: page(css('  background: #f7e6c9;\n  color: #4a2f12;', BUTTON.replace('background: var(--ink); color: var(--moon)', 'background: #c9772b; color: #fff8ee'))) },
  { id: 'c', label: 'C', note: 'Quiet line', files: page(css('  background: transparent;\n  color: var(--ink);\n  border-bottom: 2px solid var(--ink);', BUTTON.replace('border: 0', 'border: 2px solid var(--ink)').replace('background: var(--ink); color: var(--moon)', 'background: transparent; color: var(--ink)'))) },
];

const VERSIONS: Version[] = [
  { id: 'v1', time: '09:12', by: 'Pi', message: 'First draft', files: page(CSS_V1) },
  { id: 'v2', time: '09:20', by: 'Pi', label: 'Night header', message: 'Make the header feel like night', files: page(CSS) },
];

const NOTES: Note[] = [
  { id: 'n1', path: `${DIR}landing.html`, lines: { from: 17, to: 17 }, by: 'Pi', text: 'The headline could say what you sell: "Small-batch tea, steeped slow" is clearer than "midnight".' },
  { id: 'n2', path: `${DIR}landing.css`, lines: { from: 22, to: 22 }, by: 'Pi', text: 'The button\'s hover color is close to the ink: add a glow so it reads as pressed.' },
];
const CRITIQUE: Note[] = [
  { id: 'c1', path: `${DIR}landing.css`, lines: { from: 25, to: 27 }, by: 'Critic · qwen3.8-27b', kind: 'critique', text: 'The cards have no hover or focus state: keyboard users cannot tell where they are.' },
  { id: 'c2', path: `${DIR}landing.css`, lines: { from: 5, to: 12 }, by: 'Critic · qwen3.8-27b', kind: 'critique', text: 'On a phone the nav wraps under the logo: shrink the padding or fold the nav.' },
];

const art = (a: string, b: string, shape: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/>${shape}</svg>`)}`;
const moon = '<circle cx="250" cy="110" r="54" fill="#f4efe6"/><circle cx="272" cy="96" r="50" fill="#2a1f4d"/>';
const leaf = '<path d="M120 220 C140 120 260 90 300 80 C290 150 220 230 120 220Z" fill="#b8e0c8"/><path d="M120 220 C180 170 240 130 300 80" stroke="#2f6b4f" stroke-width="4" fill="none"/>';

const CANVASES: Record<string, { title: string; files: CanvasFile[] }> = {
  landing: { title: 'Moonleaf landing', files: LANDING },
  doc: { title: 'Brewing guide', files: [{ path: '.vesper/canvas/guide.md', text: '# Moonleaf brewing guide\n\nTea is patient. These notes keep each cup **honest**.\n\n## Water\n\n| Tea | Water | Time |\n|---|---|---|\n| Night Jasmine | 80 °C | 3 min |\n| Ember Oolong | 90 °C | 4 min |\n| Silver Mint | 100 °C | 5 min |\n\n> Pour slowly. Let the leaves open.\n\n## Why it matters\n\nToo hot and the leaves turn bitter; too cool and the cup tastes thin. A kitchen thermometer is the cheapest upgrade a tea lover can buy.\n' }] },
  slides: { title: 'Moonleaf pitch', files: [{ path: '.vesper/canvas/pitch.slides.md', text: '# Moonleaf\n\nTea that tastes like midnight.\n\n---\n\n## The problem\n\n- Supermarket tea is dust in a bag\n- Good tea shops are far away\n\n---\n\n## What we do\n\nSmall-batch blends, **steeped slow**, delivered in 48 hours.\n\n---\n\n## Ask\n\n$40k to open the second roaster.\n' }] },
  data: { title: 'Sales by month', files: [{ path: '.vesper/canvas/sales.csv', text: 'month,tins,subscriptions\nJan,120,34\nFeb,168,41\nMar,142,55\nApr,201,63\nMay,236,78\nJun,280,96\n' }] },
  diagram: { title: 'Order flow', files: [{ path: '.vesper/canvas/flow.mmd', text: 'flowchart LR\n  A[Order] --> B{In stock?}\n  B -- yes --> C[Pack the tin]\n  B -- no --> D[Brew a new batch]\n  D --> C\n  C --> E[Ship in 48 h]\n  E --> F((A happy cup))\n' }] },
  images: { title: 'Label renders', files: [
    { path: '.vesper/canvas/renders/moon-01.webp', text: art('#2a1f4d', '#6d4fd8', moon), changed: true },
    { path: '.vesper/canvas/renders/moon-02.webp', text: art('#1d1b2f', '#b69cff', moon) },
    { path: '.vesper/canvas/renders/leaf-01.webp', text: art('#f4efe6', '#b8e0c8', leaf) },
    { path: '.vesper/canvas/renders/leaf-02.webp', text: art('#fff8ee', '#c9772b', leaf) },
  ] },
};

type Said = { who: 'you' | 'pi'; instruction?: Instruction; text?: string; version?: string; image?: string };
const SCENES = ['suggest', 'notes', 'busy', 'question', 'pick', 'brief'] as const;
type Scene = (typeof SCENES)[number];

export function Demo() {
  const [which, setWhich] = useState('landing');
  const [scenes, setScenes] = useState<Scene[]>(['suggest']);
  const [files, setFiles] = useState(CANVASES);
  const [proposal, setProposal] = useState<Proposal | null>({ path: `${DIR}landing.css`, text: PROPOSED, note: 'A sticky header, a softer hover and rounder cards.' });
  const [notes, setNotes] = useState(NOTES);
  const [critiquing, setCritiquing] = useState(false);
  const [versions, setVersions] = useState(VERSIONS);
  const [brief, setBrief] = useState('Moonleaf: calm, a little magical. Ink #1d1b2f, moon #f4efe6, glow #b69cff.');
  const [output, setOutput] = useState<ConsoleLine[]>([]);
  const [showVersion, setShowVersion] = useState<string | null>(null);
  // The model's own requests (its `canvas` tool): look at the page, read its console.
  const [request, setRequest] = useState<CanvasRequest | null>(null);
  const [said, setSaid] = useState<Said[]>([
    { who: 'pi', text: 'Here is a first draft of the landing, as three files.', version: 'v1' },
    { who: 'you', instruction: { path: `${DIR}landing.css`, lines: { from: 5, to: 12 }, message: 'Make the header feel like night', mode: 'edit', locked: true } },
    { who: 'pi', text: 'Done: the header is ink now. I pointed at it in the canvas.', version: 'v2' },
  ]);
  const on = (s: Scene) => which === 'landing' && scenes.includes(s);
  const say = (item: Said) => setSaid(s => [...s, item]);
  const current = files[which].files;
  const setCss = (text: string) => setFiles(f => ({ ...f, landing: { ...f.landing, files: f.landing.files.map(x => (x.path.endsWith('.css') ? { ...x, text } : x)) } }));
  const cssNow = files.landing.files.find(f => f.path.endsWith('.css'))!.text;

  const reply = (i: Instruction) => {
    const where = i.lines ? ` (lines ${i.lines.from}–${i.lines.to})` : '';
    const text = i.mode === 'suggest' ? `I left my changes as suggestions${where}: take the ones you like.`
      : i.mode === 'variants' ? 'I made three variants: open Variants to compare them.'
      : `Done${where}.${i.think ? ' I thought it through first.' : ''}`;
    setTimeout(() => say({ who: 'pi', text }), 500);
  };

  return (
    <Stack gap={3}>
      <Row gap={2} wrap>
        <ToggleGroup value={which} onValueChange={(v: string) => v && setWhich(v)}>
          {Object.entries(CANVASES).map(([id, c]) => <ToggleGroupItem key={id} value={id}>{c.title}</ToggleGroupItem>)}
        </ToggleGroup>
        {which === 'landing' && <Button size="sm" variant="outline" icon="eye" onClick={() => setRequest({ id: `look-${Date.now()}`, action: 'look', width: 375 })}>Pi: look 375</Button>}
        {which === 'landing' && <Button size="sm" variant="outline" icon="terminal" onClick={() => setRequest({ id: `console-${Date.now()}`, action: 'console' })}>Pi: console</Button>}
        {which === 'landing' && SCENES.map(s => (
          <Toggle key={s} size="sm" pressed={scenes.includes(s)} onPressedChange={(p: boolean) => setScenes(list => (p ? [...list, s] : list.filter(x => x !== s)))}>{s}</Toggle>
        ))}
      </Row>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) minmax(0, 1fr)', gap: '16px', height: '760px' }}>
        <Stack gap={2} overflow="scroll-y">
          {said.map((item, n) => (
            item.who === 'you'
              ? <Message key={n} tone="user"><MessageHeader who="You" />{item.instruction ? <InstructionChip instruction={item.instruction} /> : item.text}{item.instruction?.image && <SimpleImage src={item.instruction.image} alt="" radius="md" expandable={true} style={{ display: 'block', width: '100%', marginTop: '8px' }} />}</Message>
              : (
                <div key={n} role="button" tabIndex={0} style={{ cursor: item.version ? 'pointer' : 'default' }} title={item.version ? 'See the canvas as it was then' : undefined}
                  onClick={() => item.version && setShowVersion(v => (v === item.version ? null : item.version!))}>
                  <Message><MessageHeader who="Pi" end={item.version ? <Icon name="history" size={13} /> : undefined} />{item.text}{item.image && <SimpleImage src={item.image} alt="" radius="md" expandable={true} style={{ display: 'block', width: '100%', marginTop: '8px' }} />}</Message>
                </div>
              )
          ))}
        </Stack>
        <CanvasView key={which} title={files[which].title} files={current}
          focus={which === 'landing' ? { path: `${DIR}landing.css`, lines: { from: 5, to: 12 }, note: 'The header is ink now, so the moon logo stands out.' } : null}
          activity={which === 'landing' ? 'Looked at the preview at 375 px' : null}
          busy={on('busy') ? { path: `${DIR}landing.css`, lines: { from: 16, to: 21 } } : null}
          proposal={on('suggest') ? proposal : null}
          notes={on('notes') ? notes : []}
          critiquing={critiquing}
          variants={which === 'landing' ? VARIANTS : []}
          versions={which === 'landing' ? versions : []}
          question={on('question') ? { text: 'Should the header stay dark when you scroll, or turn light?', options: ['Stay dark', 'Turn light', 'You choose'] } : null}
          askPick={on('pick') ? 'click the element you want bigger.' : null}
          brief={on('brief') ? brief : ''}
          prompts={[
            { title: 'Moonleaf palette', text: 'Use the Moonleaf palette: ink #1d1b2f, moon #f4efe6, glow #b69cff.' },
            { title: 'Make it cozy', text: 'Warmer words, rounder corners, softer shadows.' },
          ]}
          output={output}
          showVersion={showVersion}
          request={request}
          onReply={(id, reply: any) => {
            setRequest(null);
            if (reply.image) say({ who: 'pi', text: `I looked at the page at ${reply.width} px:`, image: reply.image });
            else if (reply.lines) say({ who: 'pi', text: reply.lines.length ? reply.lines.map((l: ConsoleLine) => `[${l.level}] ${l.text}`).join('\n') : 'The console is empty.' });
            else say({ who: 'pi', text: `(${id}) ${reply.error ?? 'no answer'}` });
          }}
          onInstruct={i => { say({ who: 'you', instruction: i }); reply(i); }}
          onEdit={(path, text) => setFiles(f => ({ ...f, [which]: { ...f[which], files: f[which].files.map(x => (x.path === path ? { ...x, text } : x)) } }))}
          onTake={(_, i) => proposal && setCss(takeChange(cssNow, proposal.text, i))}
          onLeave={(_, i, reason) => {
            if (!proposal) return;
            setProposal({ ...proposal, text: leaveChange(cssNow, proposal.text, i) });
            if (reason) say({ who: 'you', text: `✕ ${reason}` });
          }}
          onTakeAll={() => { if (proposal) { setCss(proposal.text); setProposal(null); } }}
          onLeaveAll={() => setProposal(null)}
          onApplyNote={n => setNotes(list => list.filter(x => x.id !== n.id))}
          onIgnoreNote={n => setNotes(list => list.filter(x => x.id !== n.id))}
          onCritique={() => { setCritiquing(true); setTimeout(() => { setNotes(list => [...list, ...CRITIQUE]); setCritiquing(false); }, 1200); }}
          onKeepVariant={v => { setFiles(f => ({ ...f, landing: { ...f.landing, files: v.files } })); say({ who: 'you', text: `Keep ${v.label} (${v.note})` }); }}
          onRestore={v => { setFiles(f => ({ ...f, landing: { ...f.landing, files: v.files } })); setShowVersion(null); say({ who: 'you', text: `Back to ${v.label ?? v.time}` }); }}
          onCheckpoint={label => setVersions(list => [...list, { id: `v${list.length + 1}`, time: 'now', by: 'You', label, files: current }])}
          onAnswer={o => { say({ who: 'you', text: o }); setScenes(list => list.filter(x => x !== 'question')); }}
          onPicked={p => { say({ who: 'you', text: `This one: <${p.tag}> ${p.text}` }); setScenes(list => list.filter(x => x !== 'pick')); }}
          onBrief={setBrief}
          onRun={path => setOutput([{ level: 'info', text: `▶ node ${path.split('/').pop()}` }, { level: 'error', text: 'ReferenceError: document is not defined (this script runs in the page, not in Node)' }])}
          onMaximize={() => say({ who: 'you', text: '(would open this canvas in UI Studio)' })}
          onSendToNote={path => say({ who: 'you', text: `(would send ${path.split('/').pop()} to a note)` })}
        />
      </div>
    </Stack>
  );
}
