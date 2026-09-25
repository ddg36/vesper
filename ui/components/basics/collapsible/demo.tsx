import { useState } from 'preact/hooks';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from './Collapsible.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

const REPOS = ['@vesper/ui-core', '@vesper/labs-studio', '@vesper/musica', '@vesper/voz-engine', '@vesper/scratchpad'];

export function Demo() {
  const [open, setOpen] = useState(false);

  return (
    <Stack gap={6}>
      <Collapsible open={open} onOpenChange={setOpen} className="vesper-collapsible-demo">
        <Row gap={0} justify="between" className="vesper-collapsible-demo-header">
          <span>@vesper has <strong>{REPOS.length}</strong> repos</span>
          <CollapsibleTrigger>{open ? 'Hide' : 'Show all'}</CollapsibleTrigger>
        </Row>
        <CollapsibleContent>
          <Stack gap={0}>
            {REPOS.map(r => <div class="vesper-collapsible-demo-item" key={r}>{r}</div>)}
          </Stack>
        </CollapsibleContent>
      </Collapsible>

      <Collapsible className="vesper-collapsible-demo vesper-collapsible-faq">
        <CollapsibleTrigger>What is vesper?</CollapsibleTrigger>
        <CollapsibleContent>
          <p class="vesper-collapsible-demo-text">A local-first assistant built with Preact and TSX on a Rust backend.</p>
        </CollapsibleContent>
      </Collapsible>
    </Stack>
  );
}
