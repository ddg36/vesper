import { SimpleImage } from '../image/Image.tsx';
import '../image/image.css';
import './presence.css';

export type PresenceState = 'ready' | 'thinking' | 'speaking' | 'working' | 'listening' | 'error' | 'sleeping';
export type PresenceMood = 'neutral' | 'happy' | 'sad' | 'surprised' | 'focused' | 'annoyed' | 'curious';

const MOUTH: Record<PresenceMood, string> = {
 neutral: 'M40 66 Q50 70 60 66',
 happy: 'M36 63 Q50 78 64 63',
 sad: 'M38 71 Q50 62 62 71',
 surprised: 'M46 67 a4 5 0 1 0 8 0 a4 5 0 1 0 -8 0',
 focused: 'M42 67 L58 67',
 annoyed: 'M40 69 Q50 65 60 69',
 curious: 'M40 67 Q52 72 60 64',
};
const BROWS: Record<PresenceMood, [string, string]> = {
 neutral: ['M30 38 L42 37', 'M58 37 L70 38'],
 happy: ['M30 37 Q36 33 42 36', 'M58 36 Q64 33 70 37'],
 sad: ['M30 36 L42 39', 'M58 39 L70 36'],
 surprised: ['M30 33 Q36 29 42 32', 'M58 32 Q64 29 70 33'],
 focused: ['M30 39 L42 40', 'M58 40 L70 39'],
 annoyed: ['M30 36 L42 40', 'M58 40 L70 36'],
 curious: ['M30 38 L42 38', 'M58 34 Q64 31 70 35'],
};

export function Presence({ state = 'ready', mood = 'neutral', src, size = 48, label, className = '', onClick }: {
 state?: PresenceState; mood?: PresenceMood; src?: string | null; size?: number; label?: string; className?: string; onClick?: () => void;
}) {
 const cls = ['vesper-presence', `is-${state}`, `mood-${mood}`, onClick && 'is-button', className].filter(Boolean).join(' ');
 const body = src
? <SimpleImage src={src} alt="" radius="full" size={size} expandable={false} className="vesper-presence-image vesper-image is-avatar" />
 : (
 <svg class="vesper-presence-face" viewBox="0 0 100 100" aria-hidden="true">
 <circle class="vesper-presence-ring" cx="50" cy="50" r="47" />
 <circle class="vesper-presence-head" cx="50" cy="50" r="42" />
 <ellipse class="vesper-presence-light" cx="44" cy="34" rx="24" ry="16" />
 <path class="vesper-presence-brow" d={BROWS[mood][0]} />
 <path class="vesper-presence-brow" d={BROWS[mood][1]} />
 <g class="vesper-presence-eyes">
 <ellipse class="vesper-presence-eye" cx="36" cy="49" rx="5" ry="6.5" />
 <ellipse class="vesper-presence-eye" cx="64" cy="49" rx="5" ry="6.5" />
 </g>
 <path class="vesper-presence-mouth" d={MOUTH[mood]} />
 <g class="vesper-presence-orbit"><circle cx="50" cy="4" r="3" /></g>
 </svg>
 );
 const style = { width: `${size}px`, height: `${size}px` };
 return onClick
? <button type="button" class={cls} style={style} title={label} aria-label={label} onClick={onClick}>{body}</button>
 : <span class={cls} style={style} role="img" aria-label={label} title={label}>{body}</span>;
}
