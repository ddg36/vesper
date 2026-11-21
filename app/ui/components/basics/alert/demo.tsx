import { Stack as DemoStack } from '/ui/components/basics/layout/Layout.tsx';
import { useState } from 'preact/hooks';
import { Alert, AlertTitle, AlertDescription } from './Alert.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const DEMO_ALERTS = [
  { id: 'ok', tone: 'ok', icon: 'check', title: 'Changes saved', desc: 'Your changes were saved.' },
  { id: 'warn', tone: 'warn', icon: 'warning', title: 'Low disk space', desc: 'Less than 500 MB left.' },
  { id: 'err', tone: 'err', icon: 'close', title: 'Connection failed', desc: 'Could not reach the server. Try again in a few seconds.' },
];

function Boxes() {
  const [dismissed, setDismissed] = useState(() => new Set());
  const [replayKey, setReplayKey] = useState(0);

  // Each alert dismisses itself (real dismiss, not a global toggle). `key`
  // per alert forces remount on reappear, so the fadeIn runs again.
  function dismiss(id) {
    setDismissed(prev => new Set(prev).add(id));
  }
  function resetAll() {
    setDismissed(new Set());
    setReplayKey(k => k + 1);
  }

  const anyVisible = dismissed.size < DEMO_ALERTS.length;

  return (
    <Stack gap={3}>
      <button type="button" onClick={resetAll} class="vesper-alert-demo-replay" disabled={anyVisible && dismissed.size === 0}>
        ↻ Show all
      </button>
      <Stack gap={3}>
        {DEMO_ALERTS.filter(a => !dismissed.has(a.id)).map(a => (
          <Alert key={`${a.id}-${replayKey}`} tone={a.tone} icon={a.icon} onDismiss={() => dismiss(a.id)}>
            <AlertTitle>{a.title}</AlertTitle>
            <AlertDescription>{a.desc}</AlertDescription>
          </Alert>
        ))}
        {!anyVisible && <p class="vesper-alert-demo-empty">All dismissed -- press "Show all" to bring them back.</p>}
      </Stack>
    </Stack>
  );
}

export function Demo() {
  return (
    <DemoStack gap={4}>
      <Boxes />
      {/* variant="inline": notices inside a flow, like a chat turn. */}
      <DemoStack gap={1}>
        <Alert variant="inline" tone="warn" icon="refresh">Retrying (2/3): the provider is overloaded</Alert>
        <Alert variant="inline" tone="ok" icon="check">Back on attempt 2</Alert>
        <Alert variant="inline" tone="err" icon="warning">Retry failed after 3 attempts: 529 overloaded</Alert>
      </DemoStack>
    </DemoStack>
  );
}
