import { h, render } from 'preact';
import { useState } from 'preact/hooks';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Board, useBoard } from '/ui/components/basics/board/Board.tsx';
import { HOME, zoomAround } from '/ui/components/basics/board/board.ts';
import { Waveform } from '/ui/components/basics/waveform/Waveform.tsx';
import { Tooltip, TooltipTrigger, TooltipContent } from '/ui/components/basics/tooltip/Tooltip.tsx';
import { CollapsibleLine } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { Carousel, CarouselContent, CarouselItem } from '/ui/components/basics/carousel/Carousel.tsx';
import { HoverCard, HoverCardTrigger, HoverCardContent } from '/ui/components/basics/hover-card/HoverCard.tsx';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';
import { CodeEditor } from '/ui/components/basics/code-editor/CodeEditor.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { useStatus } from '/ui/src/modules/footer/scripts/status.ts';
import { deferLightboxEditor } from '/ui/components/basics/lightbox/DeferredLightbox.tsx';
import '/ui/components/tokens.css';
import { checkGestures } from './gesture-performance.fixture';

const root = document.getElementById('fixture')!;
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 120));
const pointer = (type: string, x: number, y: number, id = 1) => new PointerEvent(type, {
  bubbles: true, cancelable: true, pointerId: id, button: 0, clientX: x, clientY: y,
});

// Runs in an isolated browser context, without the app, backend or user data.
(window as any).runBasicsPerformance = async () => {
  const metrics: Record<string, number | boolean> = {};
  const checks: Record<string, boolean> = {};
  const gestures = await checkGestures(root);
  Object.assign(metrics, gestures.metrics);
  Object.assign(checks, gestures.checks);
  const mount = async (node: any) => { render(null, root); render(node, root); await settle(); };

  // Cross-module contract: Basics/input is used in Settings and search fields;
  // Basics/textarea is used in Chat, Wiki, Scratchpad, and ComfyUI.
  let oldInputEvents = 0, newInputEvents = 0;
  await mount(<Input value="same" onInput={() => oldInputEvents++} />);
  const stableInput = root.querySelector('input') as HTMLInputElement;
  render(<Input value="same" onInput={() => newInputEvents++} />, root);
  await settle();
  stableInput.dispatchEvent(new Event('input', { bubbles: true }));
  checks.inputReusesNodeAndLatestHandler = stableInput === root.querySelector('input') &&
    oldInputEvents === 0 && newInputEvents === 1;

  for (const [variant, label] of [['composer', 'chat'], ['default', 'wiki']] as const) {
    let inputCount = 0;
    const longText = 'Reusable editor performance. '.repeat(1000);
    await mount(<Textarea variant={variant} autoGrow value={longText}
      onInput={() => inputCount++} />);
    const textarea = root.querySelector('textarea') as HTMLTextAreaElement;
    const originalStyle = window.getComputedStyle;
    let styleReads = 0;
    window.getComputedStyle = ((target: Element, ...args: any[]) => {
      if (target === textarea) styleReads++;
      return originalStyle.call(window, target, ...args as [any]);
    }) as typeof window.getComputedStyle;
    try {
      for (let i = 0; i < 40; i++) {
        textarea.value += 'x';
        textarea.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'x', inputType: 'insertText' }));
      }
      checks[`${label}InputCallbackImmediate`] = inputCount === 40 && styleReads === 0;
      await settle();
      checks[`${label}AutoGrowBatchesLayout`] = styleReads <= 1 && textarea.style.height.length > 0;
      metrics[`${label}LayoutReadsFor40Inputs`] = styleReads;
    } finally {
      window.getComputedStyle = originalStyle;
    }
  }

  let inlineEvents = 0, inlineOrderEvents = 0;
  await mount(<Textarea variant="inline" value="" onInput={() => inlineEvents++}
    onOrder={() => inlineOrderEvents++} />);
  const inline = root.querySelector('[role="textbox"]') as HTMLElement;
  inline.textContent = 'typed without any image chips';
  inline.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 's' }));
  checks.inlineEditorEmitsTextWithoutSpuriousImageOrder = inlineEvents === 1 && inlineOrderEvents === 0;

  let wheelEnabled = false;
  const row = () => <Row scroll={wheelEnabled} w={200}><span style={{ minWidth: 1000 }}>Long strip</span></Row>;
  await mount(row());
  wheelEnabled = true;
  render(row(), root);
  await settle();
  const strip = root.querySelector('.vesper-row') as HTMLElement;
  strip.dispatchEvent(new WheelEvent('wheel', { deltaY: 50, bubbles: true, cancelable: true }));
  checks.rowEnableWheel = strip.scrollLeft > 0;
  await settle();
  let reads = 0, writes = 0;
  const clientWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')!.get!;
  Object.defineProperty(strip, 'clientWidth', { configurable: true, get() { reads++; return clientWidth.call(this); } });
  const changes = new MutationObserver(records => { writes += records.length; });
  changes.observe(strip, { attributes: true, attributeFilter: ['data-more'] });
  for (let i = 0; i < 120; i++) strip.dispatchEvent(new Event('scroll'));
  await settle();
  metrics.rowWidthReads = reads;
  metrics.rowAttributeWrites = writes;
  checks.rowBatchesScroll = reads <= 2;
  checks.rowAvoidsUnchangedWrites = writes === 0;
  changes.disconnect();
  delete (strip as any).clientWidth;
  wheelEnabled = false;
  render(row(), root);
  await settle();
  const stoppedAt = strip.scrollLeft;
  strip.dispatchEvent(new WheelEvent('wheel', { deltaY: 50, bubbles: true, cancelable: true }));
  checks.rowDisableWheel = strip.scrollLeft === stoppedAt;

  let commits = 0;
  let latestView = HOME;
  function BoardFixture() {
    const [view, set] = useState(HOME);
    latestView = view;
    const b = useBoard({ view, setView: next => { commits++; set(next); } });
    return <Board b={b} pan="drag" w={500} h={300} />;
  }
  await mount(<BoardFixture />);
  const board = root.querySelector('.vesper-surface')!;
  board.dispatchEvent(pointer('pointerdown', 10, 10));
  for (let i = 1; i <= 120; i++) window.dispatchEvent(pointer('pointermove', 10 + i, 10 + i));
  window.dispatchEvent(pointer('pointerup', 130, 130));
  await settle();
  metrics.boardPanCommits = commits;
  checks.boardPanBatched = commits === 1;
  checks.boardPanFinalPosition = latestView.x === 120 && latestView.y === 120;
  board.dispatchEvent(pointer('pointerdown', 130, 130));
  window.dispatchEvent(pointer('pointermove', 140, 140, 2));
  await settle();
  checks.boardIgnoresOtherPointers = latestView.x === 120;
  window.dispatchEvent(pointer('pointercancel', 130, 130));
  const cancelledView = latestView;
  window.dispatchEvent(pointer('pointermove', 150, 150));
  await settle();
  checks.boardStopsOnCancel = latestView.x === cancelledView.x;
  window.dispatchEvent(pointer('pointerup', 150, 150));
  let expected = latestView;
  const rect = board.getBoundingClientRect();
  commits = 0;
  for (let i = 0; i < 120; i++) {
    const deltaY = i % 3 === 0 ? -40 : 10;
    const clientX = 30 + i, clientY = 60 + i;
    expected = zoomAround(expected, clientX - rect.left, clientY - rect.top, Math.exp(-deltaY * .0015), { min: .1, max: 10 });
    board.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX, clientY, cancelable: true }));
  }
  await settle();
  metrics.boardWheelCommits = commits;
  checks.boardWheelBatched = commits === 1;
  checks.boardWheelPreservesOrder = ['x', 'y', 'z'].every(k => Math.abs(latestView[k] - expected[k]) < 1e-7);
  board.dispatchEvent(pointer('pointerdown', 0, 0));
  window.dispatchEvent(pointer('pointermove', 10, 10));
  render(null, root);
  const beforeUnmount = commits;
  window.dispatchEvent(pointer('pointermove', 20, 20));
  await settle();
  checks.boardCleansUpOnUnmount = commits === beforeUnmount;
  window.dispatchEvent(pointer('pointerup', 20, 20));

  let peakReads = 0;
  const peaks = new Proxy(Array.from({ length: 4096 }, (_, i) => (i % 100) / 100), {
    get(target, key, receiver) { if (typeof key === 'string' && /^\d+$/.test(key)) peakReads++; return Reflect.get(target, key, receiver); },
  });
  await mount(<Waveform peaks={peaks} seconds={60} />);
  peakReads = 0;
  for (let i = 0; i < 30; i++) render(<Waveform peaks={peaks} seconds={60} from={i} to={i + 1} />, root);
  metrics.waveformPeakReadsDuringSelection = peakReads;
  checks.waveformReusesGeometry = peakReads === 0;
  checks.waveformPreservesPeaks = root.querySelectorAll('.vesper-waveform-peak').length === peaks.length;
  render(<Waveform peaks={[1, .5]} seconds={60} />, root);
  checks.waveformUpdatesPeaks = root.querySelectorAll('.vesper-waveform-peak').length === 2;

  await mount(<div style={{ display: 'flex', gap: 300, paddingTop: 100 }}>
    <Tooltip delayDuration={0}><TooltipTrigger>First</TooltipTrigger><TooltipContent>One</TooltipContent></Tooltip>
    <Tooltip delayDuration={0}><TooltipTrigger>Second</TooltipTrigger><TooltipContent>Two</TooltipContent></Tooltip>
  </div>);
  const triggers = root.querySelectorAll('.vesper-tooltip-trigger');
  triggers[1].dispatchEvent(new MouseEvent('mouseenter'));
  for (let i = 0; i < 20 && !document.querySelector('[role=tooltip]'); i++) await settle();
  const tip = document.querySelector('[role=tooltip]')!;
  if (!tip) throw new Error(`Tooltip did not open: ${document.body.innerHTML}`);
  const triggerRect = triggers[1].getBoundingClientRect(), tipRect = tip.getBoundingClientRect();
  checks.tooltipUsesOwnAnchor = Math.abs((tipRect.left + tipRect.width / 2) - (triggerRect.left + triggerRect.width / 2)) < 3;
  checks.tooltipPrefersTop = tipRect.bottom <= triggerRect.top;
  triggers[1].dispatchEvent(new MouseEvent('mouseleave'));
  await settle();
  checks.tooltipCloses = !document.querySelector('[role=tooltip]');
  (triggers[0] as HTMLElement).focus();
  for (let i = 0; i < 20 && !document.querySelector('[role=tooltip]'); i++) await settle();
  checks.tooltipKeyboardFocus = !!document.querySelector('[role=tooltip]');
  const tooltipId = triggers[0].getAttribute('aria-describedby');
  checks.tooltipAccessibleDescription = !!tooltipId && document.getElementById(tooltipId)?.textContent === 'One';
  triggers[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  checks.tooltipEscape = !document.querySelector('[role=tooltip]');

  // Long delays must be cancelled when their owner leaves the tree.
  const originalTimeout = window.setTimeout, originalClear = window.clearTimeout;
  const delayed = new Set<number>();
  window.setTimeout = ((handler: TimerHandler, delay?: number, ...args: any[]) => {
    const id = originalTimeout(handler, delay, ...args);
    if (delay === 60_000) delayed.add(id);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = id => { delayed.delete(id!); originalClear(id); };
  try {
    await mount(<Tooltip delayDuration={60_000}><TooltipTrigger>Timer</TooltipTrigger><TooltipContent>Pending</TooltipContent></Tooltip>);
    root.querySelector('.vesper-tooltip-trigger')!.dispatchEvent(new MouseEvent('mouseenter'));
    render(null, root);
    checks.tooltipCancelsTimer = delayed.size === 0;
    const TimerHover = HoverCard as any, TimerTrigger = HoverCardTrigger as any, TimerContent = HoverCardContent as any;
    await mount(<TimerHover openDelay={60_000}><TimerTrigger>Timer</TimerTrigger><TimerContent>Pending</TimerContent></TimerHover>);
    root.querySelector('.vesper-hover-card-trigger')!.dispatchEvent(new MouseEvent('mouseenter'));
    render(null, root);
    checks.hoverCardCancelsTimer = delayed.size === 0;
  } finally {
    delayed.forEach(originalClear);
    window.setTimeout = originalTimeout;
    window.clearTimeout = originalClear;
  }

  const anchor = document.createElement('button');
  anchor.textContent = 'Anchor';
  anchor.style.cssText = 'position:fixed;top:200px;left:200px;width:140px;height:30px';
  document.body.append(anchor);
  const panel = (gap: number, prefer: string, matchWidth: boolean) => <FloatingPanel anchorEl={anchor} gap={gap}
    prefer={prefer} matchWidth={matchWidth} class="test-floating-panel">Panel</FloatingPanel>;
  await mount(panel(6, 'down', false));
  for (let i = 0; i < 20 && !document.querySelector('.test-floating-panel'); i++) await settle();
  render(panel(20, 'up', true), root);
  await settle();
  window.dispatchEvent(new Event('resize'));
  await settle();
  const panelRect = document.querySelector('.test-floating-panel')!.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  checks.floatingPanelUpdatesOptions = Math.abs(panelRect.bottom - (anchorRect.top - 20)) < 2 && Math.abs(panelRect.width - anchorRect.width) < 2;
  render(null, root);
  anchor.remove();

  await mount(<CollapsibleLine label="Running" tone="running"><pre>Output</pre></CollapsibleLine>);
  const body = root.querySelector('.vesper-collapsible-line-body')!;
  let scans = 0;
  const query = body.querySelectorAll.bind(body);
  body.querySelectorAll = ((selector: string) => { scans++; return query(selector); }) as any;
  body.querySelector('pre')!.textContent += '\nMore';
  await settle();
  metrics.closedCollapsibleScans = scans;
  checks.closedCollapsibleDoesNotFollow = scans === 0;
  (root.querySelector('.vesper-collapsible-trigger') as HTMLElement).click();
  await settle();
  const output = body.querySelector('pre') as HTMLElement;
  output.style.cssText = 'height:80px;overflow:auto';
  output.textContent = 'Output\n'.repeat(100);
  await settle();
  checks.openCollapsibleFollowsOutput = output.scrollTop > 0;
  output.scrollTop = 0;
  output.dispatchEvent(new Event('scroll'));
  output.textContent += 'Later output\n';
  await settle();
  checks.collapsibleRespectsScrollback = output.scrollTop === 0;

  // These compound components inject their internal props at runtime.
  const TestCarousel = Carousel as any, TestContent = CarouselContent as any, TestItem = CarouselItem as any;
  await mount(<TestCarousel><TestContent>{[1, 2, 3].map(i => <TestItem key={i}>{i}</TestItem>)}</TestContent></TestCarousel>);
  const viewport = root.querySelector('.vesper-carousel-viewport')!;
  let itemScans = 0;
  const items = viewport.querySelectorAll.bind(viewport);
  viewport.querySelectorAll = ((selector: string) => { itemScans++; return items(selector); }) as any;
  for (let i = 0; i < 120; i++) viewport.dispatchEvent(new Event('scroll'));
  await settle();
  metrics.carouselItemScans = itemScans;
  checks.carouselBatchesScroll = itemScans <= 1;

  const documentText = Array.from({ length: 4000 }, (_, i) => `Line ${i + 1}`).join('\n');
  let offsetReads = 0;
  const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')!;
  Object.defineProperty(HTMLElement.prototype, 'offsetTop', { ...offset, get() {
    if (this.classList.contains('vesper-code-line')) offsetReads++;
    return offset.get!.call(this);
  } });
  try { await mount(<div style={{ height: 300 }}><CodeEditor value={documentText} /></div>); }
  finally { Object.defineProperty(HTMLElement.prototype, 'offsetTop', offset); }
  metrics.editorUnmarkedOffsetReads = offsetReads;
  checks.editorSkipsUnusedMarkerMeasurements = offsetReads === 0;
  const editorView = root.querySelector('.vesper-code-editor-view')!;
  const editorInput = root.querySelector('textarea')!;
  const firstLine = editorView.firstElementChild;
  let replaced = 0;
  const editorChanges = new MutationObserver(records => { for (const record of records) replaced += record.removedNodes.length; });
  editorChanges.observe(editorView, { childList: true });
  for (let i = 1; i <= 6; i++) {
    editorInput.setSelectionRange(i * 4000, i * 4000);
    editorInput.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowDown' }));
    await settle();
  }
  editorChanges.disconnect();
  metrics.editorReplacedLinesOnCursorMoves = replaced;
  checks.editorRetainsLineNodes = editorView.firstElementChild === firstLine;
  checks.editorCurrentLineUpdates = editorView.querySelector('.is-current')?.getAttribute('data-n') === String(documentText.slice(0, 24000).split('\n').length);
  const targetLine = editorView.children[3500] as HTMLElement;
  const targetBox = targetLine.getBoundingClientRect();
  const nativeRect = Element.prototype.getBoundingClientRect;
  let rectReads = 0;
  Element.prototype.getBoundingClientRect = function () {
    if (this.classList.contains('vesper-code-line')) rectReads++;
    return nativeRect.call(this);
  };
  try {
    root.querySelector('.vesper-code-editor-sizer')!.dispatchEvent(pointer('pointerdown', targetBox.left + 1, targetBox.top + 1));
    window.dispatchEvent(pointer('pointerup', targetBox.left + 1, targetBox.top + 1));
  } finally { Element.prototype.getBoundingClientRect = nativeRect; }
  await settle();
  metrics.editorGutterGeometryReads = rectReads;
  checks.editorGutterSearchIsBounded = rectReads <= 30;
  checks.editorGutterSelectsCorrectLine = editorInput.value.slice(editorInput.selectionStart, editorInput.selectionEnd) === 'Line 3501\n';
  render(<div style={{ height: 300 }}><CodeEditor value={'Changed\nSecond'} marker="check" checked={[true, false]} error={{ line: 2 }} /></div>, root);
  await settle();
  checks.editorTextAndMarkersUpdate = root.querySelectorAll('.vesper-code-line').length === 2
    && root.querySelector('.vesper-code-line')?.textContent === 'Changed'
    && root.querySelector('.vesper-code-line')?.classList.contains('is-done')
    && root.querySelector('.is-error')?.getAttribute('data-n') === '2'
    && root.querySelectorAll('.vesper-code-editor-check').length === 2;
  const wrappedText = 'A long wrapped first line '.repeat(30) + '\nSecond wrapped line\nThird';
  await mount(<div style={{ width: 260, height: 300 }}><CodeEditor value={wrappedText} wrap /></div>);
  const wrappedLine = root.querySelectorAll('.vesper-code-line')[1].getBoundingClientRect();
  root.querySelector('.vesper-code-editor-sizer')!.dispatchEvent(pointer('pointerdown', wrappedLine.left + 1, wrappedLine.top + 1));
  window.dispatchEvent(pointer('pointerup', wrappedLine.left + 1, wrappedLine.top + 1));
  await settle();
  const wrappedInput = root.querySelector('textarea')!;
  checks.editorWrappedGutterSelection = wrappedInput.value.slice(wrappedInput.selectionStart, wrappedInput.selectionEnd) === 'Second wrapped line\n';
  root.querySelector('.vesper-code-editor-sizer')!.dispatchEvent(pointer('pointerdown', wrappedLine.left + 1, wrappedLine.top + 1));
  const selection = wrappedInput.selectionStart;
  window.dispatchEvent(pointer('pointercancel', wrappedLine.left + 1, wrappedLine.top + 1));
  window.dispatchEvent(pointer('pointermove', wrappedLine.left + 1, 0));
  await settle();
  checks.editorStopsCancelledSelection = wrappedInput.selectionStart === selection;

  const nativeFetch = window.fetch, nativeInterval = window.setInterval, clearInterval = window.clearInterval;
  const visibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  let visible = true, statusRequests = 0;
  let intervalId = 100000;
  const intervals = new Map<number, () => void>();
  const responses: ((response: Response) => void)[] = [];
  window.setInterval = ((callback: () => void, ms: number) => {
    if (ms !== 5000) throw new Error(`Unexpected interval: ${ms}`);
    const id = ++intervalId; intervals.set(id, callback); return id;
  }) as typeof window.setInterval;
  window.clearInterval = id => { intervals.delete(id!); };
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible ? 'visible' : 'hidden' });
  window.fetch = ((input, init) => {
    if (String(input) !== '/api/footer/status') return nativeFetch(input, init);
    statusRequests++;
    return new Promise<Response>(resolve => responses.push(resolve));
  }) as typeof window.fetch;
  function StatusReader() { const status = useStatus(); return <span>{status?.pi.running ?? 'pending'}</span>; }
  const answer = (running: number) => responses.splice(0).forEach(resolve => resolve(new Response(JSON.stringify({ pi: { running } }), { status: 200 })));
  try {
    await mount(<><StatusReader /><StatusReader /></>);
    for (let i = 0; i < 4; i++) intervals.forEach(callback => callback());
    metrics.footerRequestsDuringSlowResponse = statusRequests;
    checks.footerDoesNotOverlap = statusRequests === 1;
    answer(7);
    await settle();
    checks.footerSharesResult = root.textContent === '77';
    visible = false; document.dispatchEvent(new Event('visibilitychange'));
    checks.footerStopsHiddenTimer = intervals.size === 0;
    const previous = statusRequests;
    visible = true; document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    checks.footerRefreshesOnVisibility = statusRequests === previous + 1;
    render(null, root);
    answer(99);
    await settle();
    await mount(<StatusReader />);
    checks.footerIgnoresDisposedResponse = root.textContent === '7';
    answer(8);
    await settle();
    checks.footerRecoversAfterRemount = root.textContent === '8';
    intervals.forEach(callback => callback());
    responses.splice(0).forEach(resolve => resolve(new Response('', { status: 503 })));
    await settle();
    intervals.forEach(callback => callback());
    answer(9);
    await settle();
    checks.footerRecoversAfterError = root.textContent === '9';
    render(null, root);
    checks.footerCleansUpTimer = intervals.size === 0;
  } finally {
    render(null, root); answer(0);
    window.fetch = nativeFetch; window.setInterval = nativeInterval; window.clearInterval = clearInterval;
    if (visibility) Object.defineProperty(document, 'visibilityState', visibility);
    else delete (document as any).visibilityState;
  }

  const testImage = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="teal"/></svg>');
  let editorLoads = 0;
  let finishEditor!: (editor: any) => void;
  const Deferred = deferLightboxEditor(() => { editorLoads++; return new Promise(resolve => { finishEditor = resolve; }); });
  checks.lightboxDefersEditorCode = editorLoads === 0;
  const FakeEditor = (props: any) => <div class="test-loaded-editor">{props.alt}</div>;
  const closeImage = () => render(null, root);
  await mount(<><Deferred src={testImage} alt="First" onClose={closeImage} /><Deferred src={testImage} alt="Second" onClose={closeImage} /></>);
  checks.lightboxSharesPendingCode = editorLoads === 1;
  checks.lightboxLoadingCanClose = !!document.querySelector('.vesper-lightbox[aria-busy=true] button');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  checks.lightboxClosesWhileLoading = !document.querySelector('.vesper-lightbox');
  finishEditor(FakeEditor);
  await settle();
  checks.lightboxDoesNotReopenAfterLoad = !root.querySelector('.test-loaded-editor');
  await mount(<Deferred src={testImage} alt="Reopened" onClose={closeImage} />);
  checks.lightboxReusesLoadedEditor = editorLoads === 1 && root.textContent === 'Reopened';

  let failedLoads = 0;
  const RetryEditor = deferLightboxEditor(async () => { if (++failedLoads === 1) throw new Error('Offline fixture'); return FakeEditor; });
  await mount(<RetryEditor src={testImage} alt="Fallback" onClose={closeImage} />);
  for (let i = 0; i < 20 && !document.querySelector('.vesper-lightbox:not([aria-busy])'); i++) await settle();
  checks.lightboxFallsBackOnFailure = !!document.querySelector('.vesper-lightbox:not([aria-busy]) img');
  await mount(<RetryEditor src={testImage} alt="Retry succeeded" onClose={closeImage} />);
  checks.lightboxRetriesAfterReopen = failedLoads === 2 && root.textContent === 'Retry succeeded';

  const RealEditor = deferLightboxEditor(() => import('/ui/components/demo_uistudio/toolkits/ImageLightbox.tsx').then(module => module.ImageLightbox));
  await mount(<RealEditor src={testImage} alt="Real image editor" onClose={closeImage} />);
  for (let i = 0; i < 60 && !document.querySelector('.vesper-lightbox-editor'); i++) await settle();
  checks.lightboxLoadsRealEditor = !!document.querySelector('.vesper-lightbox-editor');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  checks.lightboxRealEditorCanClose = !document.querySelector('.vesper-lightbox');
  // Close in the microtask after image decoding, before its fit frame runs.
  // This exposed a delayed read through an already-unmounted board ref.
  const { ImageEditor } = await import('/ui/components/demo_uistudio/toolkits/toolkits.tsx');
  let decodedImageClosed = false;
  await mount(<ImageEditor src={testImage} onPages={pages => {
    if (!pages.some(page => page.els.some(el => el.kind === 'image'))) return;
    queueMicrotask(() => { render(null, root); decodedImageClosed = true; });
  }} />);
  for (let i = 0; i < 20 && !decodedImageClosed; i++) await settle();
  await settle();
  checks.imageEditorClosesBeforeFitFrame = decodedImageClosed && !root.firstChild;
  await mount(<div style={{ maxWidth: 900, margin: '40px auto', padding: 24 }}>
    <h1>Vesper basics</h1>
    <Row gap={6}>
      <Tooltip delayDuration={0}><TooltipTrigger>First control</TooltipTrigger><TooltipContent>First tooltip</TooltipContent></Tooltip>
      <Tooltip delayDuration={0}><TooltipTrigger>Second control</TooltipTrigger><TooltipContent>Correctly anchored tooltip</TooltipContent></Tooltip>
    </Row>
    <h2>Board</h2>
    <BoardFixture />
    <h2>Audio selection</h2>
    <Waveform peaks={peaks} seconds={60} from={15} to={35} />
    <h2>Streaming output</h2>
    <CollapsibleLine label="Completed task" tone="success" defaultOpen><pre>Output remains readable.</pre></CollapsibleLine>
  </div>);
  root.querySelectorAll('.vesper-tooltip-trigger')[1].dispatchEvent(new MouseEvent('mouseenter'));
  for (let i = 0; i < 20 && !document.querySelector('[role=tooltip]'); i++) await settle();
  return { metrics, checks, failed: Object.keys(checks).filter(key => !checks[key]) };
};
