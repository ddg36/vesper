import { h, render } from 'preact';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '/ui/components/basics/resizable/Resizable.tsx';
import { Sortable, SortableItem, SortableHandle } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { DrawerContent } from '/ui/components/basics/drawer/Drawer.tsx';

const settle = () => new Promise<void>(resolve => setTimeout(resolve, 120));
const pointer = (type: string, x: number, y: number, id = 1) => new PointerEvent(type, {
  bubbles: true, cancelable: true, pointerId: id, button: 0, clientX: x, clientY: y,
});
// Synthetic pointers have no browser capture. Track capture explicitly here;
// browser input/capture is tested separately by the CDP runner.
function capture(el: HTMLElement) {
  let captured: number | null = null;
  el.setPointerCapture = id => { captured = id; };
  el.hasPointerCapture = id => captured === id;
  el.releasePointerCapture = () => { captured = null; };
}

export async function checkGestures(root: HTMLElement) {
  const metrics: Record<string, number> = {};
  const checks: Record<string, boolean> = {};
  const mount = async (node: any) => { render(null, root); render(node, root); await settle(); };
  let ratio = 0, changes = 0;
  const content = <span>First</span>;
  let retainedContent = false;
  const ContentProbe = ({ children }: any) => { retainedContent = children === content; return children; };
  await mount(<ResizablePanelGroup onRatioChange={next => { ratio = next; changes++; }}>
    <ResizablePanel><ContentProbe>{content}</ContentProbe></ResizablePanel><ResizableHandle /><ResizablePanel slot="last">Last</ResizablePanel>
  </ResizablePanelGroup>);
  checks.resizeRetainsPanelContent = retainedContent;
  const group = root.querySelector('.vesper-resizable-group') as HTMLElement;
  const handle = root.querySelector('.vesper-resizable-handle') as HTMLElement;
  capture(handle);
  let geometryReads = 0;
  group.getBoundingClientRect = () => { geometryReads++; return { left: 0, top: 0, width: 1000, height: 500 } as DOMRect; };
  handle.dispatchEvent(pointer('pointerdown', 500, 0));
  for (let i = 1; i <= 120; i++) handle.dispatchEvent(pointer('pointermove', 500 + i, 0));
  handle.dispatchEvent(pointer('pointerup', 650, 0));
  await settle();
  metrics.resizeGeometryReads = geometryReads;
  checks.resizeBatchesGeometry = geometryReads <= 2;
  checks.resizeCommitsFinalPointer = Math.abs(ratio - .65) < .0001 && changes === 1;
  changes = 0;
  handle.dispatchEvent(pointer('pointerdown', 500, 0));
  handle.dispatchEvent(pointer('pointermove', 900, 0, 2));
  handle.dispatchEvent(pointer('pointerup', 900, 0, 2));
  await settle();
  checks.resizeIgnoresOtherPointers = changes === 0 && group.classList.contains('vesper-resizable-dragging');
  handle.dispatchEvent(pointer('pointercancel', 500, 0));
  changes = 0;
  handle.dispatchEvent(pointer('pointerdown', 500, 0));
  handle.dispatchEvent(pointer('pointermove', 600, 0));
  render(null, root);
  window.dispatchEvent(pointer('pointermove', 700, 0));
  await settle();
  checks.resizeUnmountCancelsFrame = changes === 0 && !group.classList.contains('vesper-resizable-dragging') && !handle.hasPointerCapture(1);
  // Cleanup even against the original implementation during baseline capture.
  handle.dispatchEvent(pointer('pointercancel', 600, 0));

  const moves: number[][] = [];
  const list = () => <Sortable onMove={(from, to) => moves.push([from, to])}>
    {[0, 1, 2].map(i => <SortableItem index={i}><SortableHandle index={i} />Item {i}</SortableItem>)}
  </Sortable>;
  await mount(list());
  const grip = root.querySelector('.vesper-sortable-handle') as HTMLElement;
  capture(grip);
  let targetReads = 0;
  root.querySelectorAll<HTMLElement>('[data-sortable-item]').forEach((el, index) => {
    el.getBoundingClientRect = () => ({ get left() { targetReads++; return 0; }, top: index * 50, width: 100, height: 50 } as DOMRect);
  });
  grip.dispatchEvent(pointer('pointerdown', 50, 25));
  for (let i = 1; i <= 120; i++) grip.dispatchEvent(pointer('pointermove', 50, 25 + i));
  await settle();
  metrics.sortableTargetGeometryReads = targetReads;
  checks.sortableBatchesTargetSearch = targetReads <= 8;
  grip.dispatchEvent(pointer('pointerup', 50, 125));
  await settle();
  checks.sortableCommitsDestination = moves.length === 1 && moves[0][0] === 0 && moves[0][1] === 2;
  moves.length = 0;
  grip.dispatchEvent(pointer('pointerdown', 50, 25));
  grip.dispatchEvent(pointer('pointermove', 50, 75));
  grip.dispatchEvent(pointer('pointerup', 50, 125));
  await settle();
  checks.sortableFlushesFinalPointer = moves.length === 1 && moves[0][1] === 2;
  moves.length = 0;
  grip.dispatchEvent(pointer('pointerdown', 50, 25));
  grip.dispatchEvent(pointer('pointermove', 50, 125, 2));
  await settle();
  checks.sortableIgnoresOtherPointers = !root.querySelector('.is-dragging');
  grip.dispatchEvent(pointer('pointercancel', 50, 25));
  grip.dispatchEvent(pointer('pointerdown', 50, 25));
  grip.dispatchEvent(pointer('pointermove', 50, 125));
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await settle();
  checks.sortableEscapeCancels = !root.querySelector('.is-dragging') && moves.length === 0 && !grip.hasPointerCapture(1);
  grip.dispatchEvent(pointer('pointerdown', 50, 25));
  grip.dispatchEvent(pointer('pointermove', 50, 125));
  render(null, root);
  const readsAtUnmount = targetReads;
  grip.dispatchEvent(pointer('pointermove', 50, 75));
  window.dispatchEvent(pointer('pointermove', 50, 75));
  await settle();
  checks.sortableUnmountCleansUp = targetReads === readsAtUnmount && moves.length === 0 && !grip.hasPointerCapture(1);
  grip.dispatchEvent(pointer('pointercancel', 50, 75));

  let closes = 0;
  const drawer = (open: boolean) => <DrawerContent open={open} onOpenChange={() => closes++} label="Test drawer">Contents</DrawerContent>;
  await mount(drawer(true));
  const drawerHandle = root.querySelector('.vesper-drawer-handle') as HTMLElement;
  // Cover the original mouse handler and the consolidated pointer handler.
  const down = (el: HTMLElement) => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientY: 10 })); el.dispatchEvent(pointer('pointerdown', 0, 10)); };
  const moveDrawer = (y: number) => { window.dispatchEvent(new MouseEvent('mousemove', { clientY: y })); window.dispatchEvent(pointer('pointermove', 0, y)); };
  down(drawerHandle);
  moveDrawer(120);
  render(drawer(false), root);
  window.dispatchEvent(new MouseEvent('mouseup', { clientY: 120 }));
  window.dispatchEvent(pointer('pointerup', 0, 120));
  checks.drawerExternalCloseCancelsGesture = closes === 0;
  render(drawer(true), root);
  await settle();
  const reopened = root.querySelector('.vesper-drawer-handle') as HTMLElement;
  down(reopened);
  moveDrawer(40);
  window.dispatchEvent(new MouseEvent('mouseup', { clientY: 40 }));
  window.dispatchEvent(pointer('pointerup', 0, 40));
  await settle();
  checks.drawerShortDragStaysOpen = closes === 0 && !(root.querySelector('.vesper-drawer-content') as HTMLElement).style.transform;
  down(reopened);
  moveDrawer(150);
  render(null, root);
  window.dispatchEvent(new MouseEvent('mouseup', { clientY: 150 }));
  window.dispatchEvent(pointer('pointerup', 0, 150));
  await settle();
  checks.drawerUnmountCleansUp = closes === 0;
  return { metrics, checks };
}

// The CDP runner uses trusted browser input here, without capture stubs.
(window as any).prepareGestureInput = async (kind: string) => {
  const root = document.getElementById('fixture')!;
  render(null, root);
  const result = { ratio: .5, moves: [] as number[][], closes: 0 };
  (window as any).gestureInputResult = result;
  if (kind === 'resize') render(<div style={{ width: 600, height: 200, margin: 30 }}>
    <ResizablePanelGroup onRatioChange={next => { result.ratio = next; }}>
      <ResizablePanel>First</ResizablePanel><ResizableHandle /><ResizablePanel slot="last">Last</ResizablePanel>
    </ResizablePanelGroup>
  </div>, root);
  if (kind === 'sort') render(<div style={{ width: 300, margin: 30 }}>
    <Sortable onMove={(from, to) => result.moves.push([from, to])}>
      {[0, 1, 2].map(i => <SortableItem index={i}><div style={{ height: 60 }}><SortableHandle index={i} />Item {i}</div></SortableItem>)}
    </Sortable>
  </div>, root);
  if (kind === 'drawer') render(<DrawerContent open label="Touch drawer" onOpenChange={() => { result.closes++; render(null, root); }}>
    <div style={{ height: 250 }}>Drag down to close</div>
  </DrawerContent>, root);
  await new Promise(resolve => setTimeout(resolve, 300));
  const selector = kind === 'resize' ? '.vesper-resizable-handle' : kind === 'sort' ? '.vesper-sortable-handle' : '.vesper-drawer-handle';
  const rect = root.querySelector(selector)!.getBoundingClientRect();
  const group = root.querySelector('.vesper-resizable-group')?.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, group: group && { left: group.left, width: group.width } };
};
