// UI Studio's drawing board: the shared editor (components/demo_uistudio/toolkits) plus what only the app does:
// talk while you draw, send the page to the chat, loop on it, have Pi build a component from it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { dataUrl, toPng } from '/ui/components/demo_uistudio/toolkits/export.ts';
import { DrawingView, type DrawingActions, type DrawingContext } from '/ui/components/demo_uistudio/toolkits/toolkits.tsx';
import { currentLang, t } from '../i18n.ts';
import { navigate } from '../navigate.ts';
import { useDictation } from './dictation.ts';
import { describe, pairSpeech, type Page, pictureOf, toComponent, toSvg, useDrawing } from '../modules/ui-studio/scripts/drawing.ts';
import './drawing.css';

/** A visual loop stops here even when the result does not match yet. */
const LOOP_ROUNDS = 5;

export function Drawing({ initial, onChange, compact = false }: { initial?: Page[]; onChange?: (pages: Page[]) => void; compact?: boolean } = {}) {
  const s = useDrawing(initial, onChange);

  // Voice + pointer: phrases heard while drawing, each with the strokes made as it was said.
  const said = useRef<{ text: string; at: number }[]>([]);
  const born = useRef(new Map<string, number>());
  const listenedFrom = useRef(0);
  const [heard, setHeard] = useState(0);
  const dictation = useDictation(text => { said.current.push({ text, at: Date.now() }); setHeard(n => n + 1); }, currentLang());
  useEffect(() => { for (const e of s.page.els) if (!born.current.has(e.id)) born.current.set(e.id, Date.now()); }, [s.page.els]);
  const listen = () => { if (!dictation.listening) listenedFrom.current = Date.now(); dictation.toggle(); };
  const forget = () => { said.current = []; setHeard(0); };

  /** What was said while drawing, each phrase with what was drawn meanwhile (in words). */
  const spoken = () => {
    const area = pictureOf(s.page.els).area ?? { x: 0, y: 0 };
    const lines = pairSpeech(said.current, born.current, listenedFrom.current).map(p => {
      const drawn = describe(s.page.els.filter(e => p.ids.includes(e.id)), area);
      return `- "${p.text}"${drawn.length ? ` — ${t('studio.d.voice_while')}: ${drawn.join('; ')}` : ''}`;
    });
    return lines.length ? `${t('studio.d.voice_heading')}\n${lines.join('\n')}` : '';
  };
  /** The page's layout in words (where each thing is), for the model to go with the picture. */
  const layout = (ctx: DrawingContext) => describe(ctx.picture.els, ctx.picture.area ?? { x: 0, y: 0 }).map(l => `- ${l}`).join('\n');
  /** The page as a picture (a frame crops it) into the chat's composer, with words to go with it. */
  const toChat = (asked: string | undefined, ctx: DrawingContext) => {
    const input = [asked, spoken()].filter(Boolean).join('\n\n') || undefined;
    toPng(toSvg(ctx.picture.els, ctx.paper, ctx.ink, ctx.picture.area)).then(dataUrl).then(image => navigate({ view: 'ai-chat', input, data: { image } }));
  };

  const actions: DrawingActions = {
    chat: toChat,
    // Visual loop: the page is the goal; Pi builds, looks at its result and fixes until they match.
    loop: ctx => toChat(t('studio.d.loop_prompt', { about: layout(ctx), rounds: LOOP_ROUNDS }), ctx),
    // Sketch → component: Pi builds the wireframe with vesper's basics, a demo.tsx included (the gallery shows it in every skin).
    component: ctx => toChat(t('studio.d.component_prompt', { about: layout(ctx), code: toComponent(ctx.els) }), ctx),
  };

  const voice = dictation.supported && (
    <Row gap={1} className="vesper-shared-voice">
      <Toggle pressed={dictation.listening} onPressedChange={listen} title={t(dictation.listening ? 'studio.d.voice_stop' : 'studio.d.voice_start')}
        aria-label={t(dictation.listening ? 'studio.d.voice_stop' : 'studio.d.voice_start')}><Icon name="mic" size={15} /></Toggle>
      {heard > 0 && <span class="vesper-shared-voice-said" title={said.current.map(p => p.text).join(' · ')}>{t('studio.d.voice_count', { n: heard })}</span>}
      {heard > 0 && <Button iconOnly size="xs" variant="ghost" icon="close" title={t('studio.d.voice_forget')} onClick={forget} />}
    </Row>
  );

  return <DrawingView s={s} initial={initial} compact={compact} actions={actions} extra={voice || undefined} />;
}
