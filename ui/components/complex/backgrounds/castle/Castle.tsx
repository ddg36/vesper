import { h } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import silhouette from './castle-silhouette.svg';
import moon from './full-moon.svg';
import '../scene.css';
import './castle.css';

const STARS = Array.from({ length: 30 }, (_, i) => [((i * 239 + 71) % 1540) + 30, ((i * 97 + 43) % 410) + 24, i % 9 === 0 ? 2 : 1, .18 + (i % 5) * .08]);
const BATS = [[380, 190, 1], [470, 260, .6], [1090, 250, .8], [1240, 320, .55], [1320, 190, .7]];

// The scene is drawn on a 1600×900 stage. Instead of cropping it to fit the
// window, the stage grows toward the spare side: more sky above in a tall
// window, more sky and hills to the sides in a wide one. The castle keeps its
// size, standing on the bottom; the moon and stars stay near the top.
function stage(width: number, height: number) {
  const ratio = height / width || 900 / 1600;
  if (ratio >= 900 / 1600) {
    const h = 1600 * ratio;
    return { x: 0, y: 900 - h, w: 1600, h };
  }
  const w = 900 / ratio;
  return { x: (1600 - w) / 2, y: 0, w, h: 900 };
}

export function Castle({ mode = 'dark' }: { mode?: 'dark' | 'light' }) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 1600, height: 900 });
  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  const { x, y, w, h } = stage(size.width, size.height);
  const id = useId();
  const sky = `${id}-sky`;
  const mask = `${id}-mask`;
  return (
    <svg ref={ref} class={`vesper-scene castle is-${mode}`} viewBox={`${x} ${y} ${w} ${h}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1"><stop class="castle-sky-a" /><stop class="castle-sky-b" offset="1" /></linearGradient>
        <mask id={mask} maskUnits="userSpaceOnUse" x="260" y="240" width="1080" height="724" style="mask-type:luminance">
          <image href={silhouette} x="260" y="240" width="1080" height="724" preserveAspectRatio="xMidYMid meet" />
        </mask>
      </defs>
      <rect x={x} y={y} width={w} height={h} fill={`url(#${sky})`} />
      <g class="castle-storm"><rect x={x} y={y} width={w} height={h} /><path transform={`translate(0 ${y})`} d="M1180 0L1088 154H1152L1064 318L1244 112H1178L1250 0ZM306 0L250 108H292L232 224L354 82H312L350 0Z" /></g>
      <g class="castle-stars">{STARS.map(([sx, sy, r, o]) => <circle cx={x + (sx / 1600) * w} cy={y + sy} r={r} style={{ opacity: o }} />)}</g>
      <image class="castle-moon" href={moon} x={x + w - 595} y={y + 60} width="240" height="240" preserveAspectRatio="xMidYMid meet" />
      <g class="castle-clouds castle-clouds-a"><path d="M-260 290Q-100 210 70 280T390 290V350H-260ZM920 330Q1080 250 1240 322T1700 350V410H920Z" /></g>
      <g class="castle-clouds castle-clouds-b"><path d="M-320 430Q-100 350 120 430T520 445V500H-320ZM900 450Q1120 365 1320 438T1720 470V520H900Z" /></g>
      <g class="castle-bats">{BATS.map(([x, y, s]) => <path transform={`translate(${x} ${y}) scale(${s})`} d="M0 5Q9-5 18 4Q27-5 36 5Q27 1 18 12Q9 1 0 5Z" />)}</g>
      <path class="castle-ridge" d={`M${x} 714H0L150 644 270 684 398 618 522 670 648 612 776 668 912 618 1042 674 1172 610 1310 674 1450 628 1600 690H${x + w}V900H${x}Z`} />
      <rect class="castle-keep" x="260" y="240" width="1080" height="724" mask={`url(#${mask})`} />
      <g class="castle-windows"><rect x="796" y="474" width="5" height="12" /><rect x="824" y="474" width="5" height="12" /><rect x="852" y="474" width="5" height="12" /><rect x="732" y="564" width="6" height="14" /></g>
    </svg>
  );
}
