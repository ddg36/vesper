// A character's expressions over one body: each one is the base picture edited by an image
// editor (Qwen Image Edit through /api/ai-chat/images/edit), not drawn again, so face, outfit
// and style stay; most emotions change the face, a few the pose too.
// Variations: "joy#2" is joy's second picture, each variation one seed for all its emotions.
import { LABELS } from './sprites.ts';

type Label = (typeof LABELS)[number];

/** How each emotion looks: its face, and for some its body. */
export const EXPRESSION_LOOKS: Record<Label, { face: string; body?: string }> = {
  admiration: { face: 'admiring gaze, sparkling eyes, slight smile' },
  amusement: { face: 'amused grin, laughing eyes' },
  anger: { face: 'angry, furrowed brows, gritted teeth', body: 'clenched fists, tense shoulders, leaning forward' },
  annoyance: { face: 'annoyed, narrowed eyes, pout' },
  approval: { face: 'approving smile, slight nod' },
  caring: { face: 'gentle caring smile, soft eyes', body: 'hand on chest' },
  confusion: { face: 'confused, raised eyebrow, head tilt' },
  curiosity: { face: 'curious, wide eyes, head tilt' },
  desire: { face: 'longing gaze, half-closed eyes, blush' },
  disappointment: { face: 'disappointed, frown, downcast eyes' },
  disapproval: { face: 'disapproving frown', body: 'crossed arms' },
  disgust: { face: 'disgusted, wrinkled nose, grimace' },
  embarrassment: { face: 'embarrassed, heavy blush, averted gaze', body: 'hands on cheeks' },
  excitement: { face: 'excited, open-mouth smile, sparkling eyes', body: 'arms raised' },
  fear: { face: 'scared, wide eyes, trembling lips', body: 'cowering, hands near face' },
  gratitude: { face: 'grateful warm smile, teary eyes', body: 'hands clasped' },
  grief: { face: 'grieving, crying, tears streaming', body: 'hands covering face, hunched' },
  joy: { face: 'joyful, big smile, closed eyes' },
  love: { face: 'loving gaze, gentle smile, blush', body: 'hands on heart' },
  nervousness: { face: 'nervous, sweatdrop, awkward smile', body: 'fidgeting hands' },
  neutral: { face: 'neutral expression, calm' },
  optimism: { face: 'hopeful smile, bright eyes' },
  pride: { face: 'proud smirk, confident', body: 'hands on hips, chest out' },
  realization: { face: 'realization, wide eyes, open mouth' },
  relief: { face: 'relieved smile, closed eyes' },
  remorse: { face: 'remorseful, guilty, downcast eyes' },
  sadness: { face: 'sad, teary eyes, frown', body: 'slumped shoulders, looking down' },
  surprise: { face: 'surprised, wide eyes, open mouth', body: 'hands raised, leaning back' },
};

export interface ExpressionJob { key: string; label: Label; face: string; body?: string; seed: number }

/** What to draw: every emotion × variation the pack lacks (or all of them, over a new body); in an
 *  outfit, its own set ("joy@kimono"). */
export function expressionJobs(have: Record<string, string>, variations: number, all: boolean, seed: number, outfit = ''): ExpressionJob[] {
  const jobs: ExpressionJob[] = [];
  for (let v = 1; v <= variations; v++) {
    for (const label of LABELS) {
      const key = `${label}${v === 1 ? '' : `#${v}`}${outfit ? `@${outfit}` : ''}`;
      if (!all && have[key]) continue;
      const look = EXPRESSION_LOOKS[label];
      jobs.push({ key, label, face: look.face, body: look.body, seed: seed + v });
    }
  }
  return jobs;
}

/** A few to see first (a face, a pose, a strong one) before the whole set is drawn. */
export const PREVIEW: Label[] = ['joy', 'anger', 'grief'];

/** What the editor is asked for one expression (the rest of the picture it keeps on its own). */
export const expressionEdit = (job: ExpressionJob, name: string) => `Change ${name}'s facial expression to: ${job.face}${job.body ? `; and the pose to: ${job.body}` : ''}`;

export interface PromptParts { name: string; face: string; body?: string; setPrompt?: string; customPrompt?: string }

/** The full instruction sent to the image editor for one expression: emotion + inheritance + custom. */
export const composeExpressionPrompt = ({ name, face, body, setPrompt, customPrompt }: PromptParts) => {
  const parts = [
    `Change ${name}'s facial expression to: ${face}${body ? `; and the pose to: ${body}` : ''}`,
    `Keep ${name}'s identity, outfit, hairstyle, camera, lighting and art style unchanged.`,
  ];
  if (setPrompt?.trim()) parts.push(setPrompt.trim());
  if (customPrompt?.trim()) parts.push(`Additional instruction: ${customPrompt.trim()}`);
  return parts.filter(Boolean).join('\n');
};

/** The full instruction for editing the reference image itself (outfit, hair, lighting, etc.). */
export const composeBasePrompt = (name: string, custom: string, setPrompt = '') => {
  const parts = [
    custom.trim(),
    `Keep ${name}'s face, hair, identity and art style unchanged.`,
  ];
  if (setPrompt?.trim()) parts.push(setPrompt.trim());
  return parts.filter(Boolean).join('\n');
};

/** A short key for the next saved base variation: A, B, C… */
export const nextBaseKey = (used: Record<string, unknown>) => {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const c of letters) if (!used[c]) return c;
  return `V${Object.keys(used).length + 1}`;
};

/** The person's prefix around the words (its {prompt}), as every picture of theirs. */
export const styled = (prefix: string, words: string) => (prefix.includes('{prompt}') ? prefix.replace('{prompt}', words) : [prefix.trim(), words].filter(Boolean).join(', '));
