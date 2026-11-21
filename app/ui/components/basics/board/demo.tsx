import { h } from 'preact';
import { Board, BoardControls, useBoard } from './Board.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

function Scene({ view }: { view: { x: number; y: number; z: number } }) {
  return (
    <svg>
      <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>
        <rect x="40" y="40" width="160" height="90" rx="10" fill="none" stroke="currentColor" stroke-width="2" />
        <circle cx="300" cy="120" r="48" fill="none" stroke="currentColor" stroke-width="2" />
        <path d="M60 220 C140 160 220 280 340 210" fill="none" stroke="currentColor" stroke-width="2" />
      </g>
    </svg>
  );
}

export function Demo() {
  const withGrid = useBoard();
  const plain = useBoard({ grid: false });
  return (
    <Stack gap={6}>
      <Stack gap={2}>
        <BoardControls b={withGrid} onFit={() => withGrid.fit({ x: 40, y: 40, w: 340, h: 240 })} />
        <Board b={withGrid} h={260} className="vesper-surface-demo">
          <Scene view={withGrid.view} />
        </Board>
        <small>Wheel zooms around the pointer; middle button or Alt + drag moves it.</small>
      </Stack>
      <Stack gap={2}>
        <BoardControls b={plain} />
        <Board b={plain} pan="drag" h={260} className="vesper-surface-demo">
          <Scene view={plain.view} />
        </Board>
        <small>No grid, any drag moves it.</small>
      </Stack>
    </Stack>
  );
}
