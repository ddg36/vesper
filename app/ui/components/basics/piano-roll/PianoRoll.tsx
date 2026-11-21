import { h } from 'preact';
import { useRef, useEffect } from 'preact/hooks';
import './piano-roll.css';

export interface RollNote {
  id: number;
  midi: number;
  at: number;
  len: number;
}

export interface PianoRollProps {
  notes: RollNote[];
  picked?: number | null;
  bars?: number;
  barTicks?: number;
  beatTicks?: number;
  width?: number;
  onPointerDown?: (e: PointerEvent) => void;
  onPointerMove?: (e: PointerEvent) => void;
  onPointerUp?: (e: PointerEvent) => void;
  gridRef?: any;
  className?: string;
}

const ROW = 14;
const TICK = 6;
const LOW = 48;
const HIGH = 84;
const ROWS = HIGH - LOW + 1;
const BLACK = [1, 3, 6, 8, 10];

const isBlack = (midi: number) => BLACK.includes(((midi % 12) + 12) % 12);
const nameOf = (midi: number) => `C${Math.floor(midi / 12) - 1}`;
const rowOf = (midi: number) => (HIGH - midi) * ROW;

export function PianoRoll({
  notes = [],
  picked = null,
  bars = 4,
  barTicks = 32,
  beatTicks = 8,
  width = 800,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  gridRef,
  className = '',
}: PianoRollProps) {
  const localGrid = useRef<HTMLDivElement>(null);
  const actualGrid = gridRef || localGrid;

  useEffect(() => {
    actualGrid.current?.scrollTo({ top: rowOf(79) - 40 });
  }, []);

  return (
    <div class={['vesper-piano-roll', className].filter(Boolean).join(' ')}>
      <div class="vesper-piano-roll-keys" style={{ height: `${ROWS * ROW}px` }}>
        {Array.from({ length: ROWS }, (_, i) => {
          const midi = HIGH - i;
          return (
            <div key={midi} class={isBlack(midi) ? 'vesper-piano-roll-key is-black' : 'vesper-piano-roll-key'} style={{ height: `${ROW}px` }}>
              {midi % 12 === 0 ? <span>{nameOf(midi)}</span> : null}
            </div>
          );
        })}
      </div>

      <div
        ref={actualGrid}
        class="vesper-piano-roll-grid"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div class="vesper-piano-roll-canvas" style={{ width: `${width}px`, height: `${ROWS * ROW}px` }}>
          {Array.from({ length: ROWS }, (_, i) => {
            const midi = HIGH - i;
            return (
              <div
                key={midi}
                class={`vesper-piano-roll-lane${isBlack(midi) ? ' is-black' : ''}${midi % 12 === 0 ? ' is-octave' : ''}`}
                style={{ top: `${i * ROW}px`, height: `${ROW}px` }}
              />
            );
          })}
          {Array.from({ length: Math.floor((bars * barTicks) / beatTicks) + 1 }, (_, b) => (
            <div key={`t${b}`} class="vesper-piano-roll-beat" style={{ left: `${b * beatTicks * TICK}px` }} />
          ))}
          {Array.from({ length: bars + 1 }, (_, b) => (
            <div key={b} class="vesper-piano-roll-bar" style={{ left: `${b * barTicks * TICK}px` }} />
          ))}
          {notes.map(n => (
            <div
              key={n.id}
              class={n.id === picked ? 'vesper-piano-roll-note is-picked' : 'vesper-piano-roll-note'}
              title={`${nameOf(n.midi).replace(/\d+$/, '')}${n.midi}`}
              style={{
                left: `${n.at * TICK}px`,
                top: `${rowOf(n.midi) + 1}px`,
                width: `${Math.max(4, n.len * TICK - 1)}px`,
                height: `${ROW - 2}px`,
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
