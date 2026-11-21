import { Avatar, AvatarFallback } from '/ui/components/basics/avatar/Avatar.tsx';
import { HoverCard, HoverCardTrigger, HoverCardContent } from './HoverCard.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <div style="padding:30px 0;">
      <HoverCard>
        <HoverCardTrigger>
          <a href="#" onClick={e => e.preventDefault()} style="color:var(--vesper-accent);font-size:13px;">@vesper</a>
        </HoverCardTrigger>
        <HoverCardContent>
          <Row gap={3}>
            <Avatar>
              <AvatarFallback>DM</AvatarFallback>
            </Avatar>
            <Stack gap={1}>
              <strong style="font-size:13px;color:var(--vesper-text);">Vesper</strong>
              <p style="margin:0;font-size:12px;color:var(--vesper-text-dim);">Building vesper, a local-first assistant.</p>
            </Stack>
          </Row>
        </HoverCardContent>
      </HoverCard>
    </div>;
}
