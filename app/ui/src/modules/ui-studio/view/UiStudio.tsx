// UI Studio tab: design vesper's screens (docs/UI_STUDIO.md). Workspace: one
// pane, or two side by side (stacked on a phone), each with its own tool.
// The other sections are the gallery: every demo (basics, ornaments,
// backgrounds, skins, modules) and the blueprints.
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '/ui/components/basics/resizable/Resizable.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { entries, groupLabel, groups, useBlueprints } from '../scripts/gallery';
import { Gallery } from './gallery/Gallery';
import { TypographyLarge } from '/ui/components/basics/typography/Typography.tsx';
import { useMediaQuery } from '/ui/components/basics/_shared/useMediaQuery.tsx';
import { useEffect } from 'preact/hooks';
import { type Link, onNavigate, takeLink } from '../../../navigate';
import type { Page } from '../scripts/drawing';
import { t } from '../../../i18n';
import { useWorkspace } from '../scripts/workspace';
import { usePlace } from '../../../place';
import { Pane } from './workspace/Pane';
import './ui-studio.css';

export function UiStudio() {
  const workspace = useWorkspace();
  const blueprints = useBlueprints();
  // On a narrow screen the two panes stack, one over the other.
  const narrow = useMediaQuery('(max-width: 640px)');
  const [section, setSection] = usePlace('studio.section', 'workspace', v => v === 'workspace' || groups.includes(v as string));
  const count = (g: string) => (g === 'blueprints' ? blueprints.drafts.length : entries.filter(e => e.group === g).length);
  // Pages sent here (a chat's image to draw on) open on the Drawing board.
  useEffect(() => {
    const drawing = (link: Link) => Array.isArray(link.data?.pages);
    const open = (link: Link | null) => {
      if (!link || !drawing(link)) return;
      workspace.openDrawing(link.data!.pages as Page[]);
      setSection('workspace');
    };
    open(takeLink('ui-studio', drawing));
    return onNavigate(link => { if (link.view === 'ui-studio') open(takeLink('ui-studio', drawing)); });
  }, []);
  return (
    <Stack gap={0} className="vesper-studio">
      <Row gap={3} className="vesper-studio-bar">
        <TypographyLarge>{t('tabs.ui-studio')}</TypographyLarge>
        <Row scroll grow>
          <Tabs value={section} onValueChange={setSection}>
            <TabsList>
              <TabsTrigger value="workspace">{t('studio.workspace')}</TabsTrigger>
              {groups.map(g => <TabsTrigger key={g} value={g}>{groupLabel(g)} {count(g)}</TabsTrigger>)}
            </TabsList>
          </Tabs>
        </Row>
        {section === 'workspace' && <ToggleGroup value={workspace.split ? 'split' : 'single'} onValueChange={(v: string | null) => v && workspace.setSplit(v === 'split')}>
          <ToggleGroupItem value="single" icon="maximize">{t('studio.single')}</ToggleGroupItem>
          <ToggleGroupItem value="split" icon="split">{t('studio.split')}</ToggleGroupItem>
        </ToggleGroup>}
      </Row>
      {section !== 'workspace' && <Gallery key={section} group={section} />}
      {/* The workspace stays mounted while the gallery is open: what is on
          the canvas is still there when you come back. */}
      <Stack grow gap={0} className={section === 'workspace' ? 'vesper-studio-panes' : 'vesper-studio-hidden'}>
      {workspace.split ? (
        <Stack gap={0} grow>
          <ResizablePanelGroup direction={narrow ? 'vertical' : 'horizontal'} ratio={workspace.ratio} onRatioChange={workspace.setRatio} min={0.18} max={0.82}>
            <ResizablePanel><Pane side="a" workspace={workspace} /></ResizablePanel>
            <ResizableHandle direction={narrow ? 'vertical' : 'horizontal'} label={t('studio.resize')} />
            <ResizablePanel slot="last"><Pane side="b" workspace={workspace} /></ResizablePanel>
          </ResizablePanelGroup>
        </Stack>
      ) : (
        <Stack grow gap={0} className="vesper-studio-panes"><Pane side="a" workspace={workspace} /></Stack>
      )}
      </Stack>
    </Stack>
  );
}
