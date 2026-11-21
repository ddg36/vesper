// One pane of the workspace: which tool it shows, its session, and the tool.
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { arrivedPages, MODES, type Mode, type Side, type Workspace } from '../../scripts/workspace';
import { Constructor } from '../../../../shared/constructor/Constructor.tsx';
import { CanvasMode } from '../canvas/CanvasMode';
import { Code } from '../code/Code';
import { Drawing } from '../../../../shared/Drawing.tsx';

/** The tool of a mode; until each is built, what it will be. */
function Tool({ mode, session }: { mode: Mode; session: string }) {
  if (mode === 'constructor') return <Constructor />;
  if (mode === 'drawing') return <Drawing key={session} initial={arrivedPages(session)} />;
  if (mode === 'code') return <Code key={session} session={session} />;
  if (mode === 'canvas') return <CanvasMode key={session} session={session} />;
  const { icon } = MODES.find(m => m.id === mode)!;
  return (
    <Stack grow align="center" justify="center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia icon={icon} />
          <EmptyTitle>{t(`studio.mode.${mode}`)}</EmptyTitle>
          <EmptyDescription>{t('studio.coming')}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </Stack>
  );
}

export function Pane({ side, workspace, showHeader = true }: { side: Side; workspace: Workspace; showHeader?: boolean }) {
  const { mode, session } = workspace.panes[side];
  const active = workspace.split && workspace.active === side;
  return (
    <Stack gap={0} className={['vesper-studio-pane', active && 'is-active'].filter(Boolean).join(' ')}
      onPointerDown={() => workspace.setActive(side)} onFocusCapture={() => workspace.setActive(side)}>
      {showHeader && (
        <Row wrap className="vesper-studio-pane-head">
          {workspace.split && <Badge variant={active ? 'default' : 'outline'}>{side.toUpperCase()}</Badge>}
          <ToggleGroup value={mode} onValueChange={(m: Mode | null) => m && workspace.setMode(side, m)}>
            {MODES.map(m => (
              <ToggleGroupItem key={m.id} value={m.id} icon={m.icon} title={t(`studio.mode.${m.id}_hint`)}>{t(`studio.mode.${m.id}`)}</ToggleGroupItem>
            ))}
          </ToggleGroup>
          <TypographyMuted>{t(`studio.mode.${mode}_hint`)}</TypographyMuted>
          <Spacer />
          <TypographyInlineCode>{session}</TypographyInlineCode>
          <Button size="sm" variant="ghost" icon="plus" title={t('studio.new_session_hint')} onClick={() => workspace.newSession(side)}>{t('studio.new_session')}</Button>
        </Row>
      )}
      <Tool mode={mode} session={session} />
    </Stack>
  );
}
