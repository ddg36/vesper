import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import type { Change } from '/ui/src/modules/ai-chat/scripts/chat/checkpoints.ts';
import { RestoreDialog } from '/ui/src/modules/ai-chat/view/chat/RestoreDialog.tsx';
import { ToolCallView } from '/ui/src/modules/ai-chat/view/chat/ToolCallView.tsx';
import { TimeMachine } from '/ui/src/modules/ai-chat/view/chat/TimeMachine.tsx';
import { ReviewCard } from '/ui/src/modules/ai-chat/view/chat/ReviewCard.tsx';

// Reverting one tool's change, simulated: a folder in memory, the file as the
// edit left it, and its checkpoint (what it was before). The real components:
// the tool's line, the restore dialog, the notice with its undo.
const PATH = 'src/greet.ts';
const BEFORE = 'export const greet = (name: string) => `hi ${name}`;\n';
const AFTER = 'export const greet = (name: string) => `hello, ${name}!`;\n';
// What reverting does (now → before), as git would say it.
const REVERT = `diff --git a/${PATH} b/${PATH}\n--- a/${PATH}\n+++ b/${PATH}\n@@ -1 +1 @@\n-${AFTER.trim()}\n+${BEFORE.trim()}`;
const DIFF = '  1 - export const greet = (name: string) => `hi ${name}`;\n  1 + export const greet = (name: string) => `hello, ${name}!`;';

export function Demo() {
  const [file, setFile] = useState(AFTER);
  const [asking, setAsking] = useState(false);
  const [undo, setUndo] = useState<string | null>(null);
  const [travel, setTravel] = useState(false);
  const [branched, setBranched] = useState('');
  // The Time Machine's line, simulated: two messages and a tool's file between them.
  const LINE = [{ id: 'm1', at: Date.now() - 3_600_000, label: 'add a greet function' }, { id: 't1', at: Date.now() - 3_000_000, label: `tool call_1 ${PATH}` }, { id: 'm2', at: Date.now() - 600_000, label: 'make it friendlier' }];
  const changes = (): Promise<Change[]> => Promise.resolve(file === BEFORE ? [] : [{ status: 'M', path: PATH }]);
  const restore = () => { const was = file; setFile(BEFORE); setUndo(was); setAsking(false); return Promise.resolve(); };
  return (
    <Stack gap={3}>
      <ToolCallView open call={{ name: 'edit', args: { path: PATH }, status: 'done', output: '', details: { diff: DIFF } }}
        onRevert={() => setAsking(true)} />
      {asking && <RestoreDialog back={false} title={`Revert the change to ${PATH}`} load={changes} loadDiff={() => Promise.resolve(file === BEFORE ? '' : REVERT)} onFiles={restore} onHunks={restore} onChatOnly={() => setAsking(false)} onClose={() => setAsking(false)} />}
      {undo !== null && (
        <Alert tone="ok" icon="history" onDismiss={() => setUndo(null)}>
          Files restored (1).{' '}
          <Button size="sm" variant="ghost" icon="undo" onClick={() => { setFile(undo); setUndo(null); }}>Undo</Button>
        </Alert>
      )}
      <Button variant="outline" icon="history" onClick={() => setTravel(true)}>Time Machine</Button>
      {branched && <TypographyMuted>{branched}</TypographyMuted>}
      {travel && <TimeMachine checkpoints={LINE} messageOf={id => (id.startsWith('m') ? `entry-${id}` : undefined)} onClose={() => setTravel(false)}
        diff={() => Promise.resolve(file === BEFORE ? '' : REVERT)} onRestore={() => restore()}
        onBranch={entryId => { restore(); setBranched(`Branched at ${entryId} (a new chat from there, the folder back).`); return Promise.resolve(); }} />}
      <ReviewCard review={{ status: 'done', text: `- **${PATH}**: \`name\` can be empty; greet it as a guest.\n- **${PATH}**: no test covers the new wording.` }} auto onAuto={() => {}} onSend={() => {}} onClose={() => {}} />
      <ReviewCard review={{ status: 'done', text: 'LGTM' }} auto onAuto={() => {}} onSend={() => {}} onClose={() => {}} />
      <ReviewCard review={{ status: 'loading' }} auto={false} onAuto={() => {}} onSend={() => {}} onClose={() => {}} />
      <TypographyMuted>The simulated folder's {PATH} now:</TypographyMuted>
      <CodeView lang="ts" text={file} className="vesper-revert-demo-file" />
    </Stack>
  );
}
