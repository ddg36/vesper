import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { ButtonGroup, ButtonGroupSeparator } from '/ui/components/basics/button-group/ButtonGroup.tsx';
import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card } from '/ui/components/basics/card/Card.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Grid, Row, Spacer, Stack } from './Layout.tsx';

const Label = ({ children }) => <TypographyMuted>{children}</TypographyMuted>;

export function Demo() {
  const [gap, setGap] = useState(2);
  const [folded, setFolded] = useState(false);
  const [rail, setRail] = useState(true);
  return (
    <Stack gap={4}>
      <Row gap={3}>
        <Label>gap</Label>
        <Slider value={[gap]} min={0} max={6} step={1} onValueChange={([g]: number[]) => setGap(g)} label="Gap" format={(g: number) => `space-${g}`} className="vesper-layout-demo-slider" />
      </Row>

      <Label>Stack: a column</Label>
      <Stack gap={gap as 2}>
        <Badge>first</Badge><Badge>second</Badge><Badge>third</Badge>
      </Stack>

      <Label>Row: side by side, centered; Spacer pushes the rest to the end</Label>
      <Row gap={gap as 2}>
        <Button size="sm" icon="plus" />
        <Badge variant="outline">folder</Badge>
        <Badge variant="outline">model</Badge>
        <Spacer />
        <Button size="sm" variant="primary" icon="send">Send</Button>
      </Row>

      <Label>Row wrap</Label>
      <Row gap={gap as 2} wrap>
        {['aurora', 'music', 'vesper', 'notes', 'photos', 'models', 'steam', 'desktop'].map(t => <Badge key={t} variant="secondary">{t}</Badge>)}
      </Row>

      <Label>Grid: as many columns as fit, each at least 160px</Label>
      <Grid gap={gap as 2} min="160px">
        {[1, 2, 3, 4, 5].map(n => <Card key={n}><Stack gap={1}><strong>Card {n}</strong><TypographyMuted>fits the width</TypographyMuted></Stack></Card>)}
      </Grid>

      <Label>w / h: hug, fixed or fill. A little app in a 240px room: fixed bars, a 120px side that folds, a list that fills and scrolls inside</Label>
      <Row>
        <Button size="sm" variant="outline" onClick={() => setFolded(f => !f)}>{folded ? 'Unfold the side' : 'Fold the side'}</Button>
      </Row>
      <Stack gap={0} h={240} contain className="vesper-layout-demo-box">
        <Row h={36} className="vesper-layout-demo-part"><strong>bar · h=36</strong><Spacer /><Badge variant="outline">w=fill</Badge></Row>
        <Row gap={0} h="fill" align="stretch">
          <Stack w={120} collapsed={folded} className="vesper-layout-demo-part">side · w=120, collapsed</Stack>
          <Stack w="fill" overflow="scroll-y" gap={1} className="vesper-layout-demo-part">
            {Array.from({ length: 20 }, (_, i) => <span key={i}>message {i + 1} · h=fill, overflow=scroll-y</span>)}
          </Stack>
        </Row>
        <Row h={28} className="vesper-layout-demo-part"><TypographyMuted>footer · h=28</TypographyMuted></Row>
      </Stack>

      <Label>Centered content: a card centered in the available space</Label>
      <Row h={160} contain className="vesper-layout-demo-box" justify="center" align="center">
        <Card><Stack gap={1}><strong>Centered card</strong><TypographyMuted>w="hug" + justify=center + align=center</TypographyMuted></Stack></Card>
      </Row>

      <Label>Left-aligned: content sticks to the start (default for Stack)</Label>
      <Row h={120} contain className="vesper-layout-demo-box">
        <Stack gap={1} w="hug" className="vesper-layout-demo-part">
          <strong>Left aligned</strong><TypographyMuted>no justify, default start</TypographyMuted>
        </Stack>
      </Row>

      <Label>Right-aligned: Spacer pushes everything to the far end</Label>
      <Row h={120} contain className="vesper-layout-demo-box">
        <Spacer />
        <Stack gap={1} w="hug" className="vesper-layout-demo-part">
          <strong>Right aligned</strong><TypographyMuted>Spacer before content</TypographyMuted>
        </Stack>
      </Row>

      <Label>Stretched to full width: w=fill in a Stack makes children stretch</Label>
      <Stack h={120} gap={1} contain className="vesper-layout-demo-box">
        <Row h="fill" className="vesper-layout-demo-part"><strong>Full width row (h=fill)</strong></Row>
        <Row h="fill" gap={1} className="vesper-layout-demo-part">
          <Stack w="fill" h="fill" className="vesper-layout-demo-part"><TypographyMuted>w=fill child 1</TypographyMuted></Stack>
          <Stack w="fill" h="fill" className="vesper-layout-demo-part"><TypographyMuted>w=fill child 2</TypographyMuted></Stack>
        </Row>
      </Stack>

      <Label>Corner anchors: top-left + bottom-right in the same box</Label>
      <Row h={160} contain className="vesper-layout-demo-box">
        <Stack w="hug" className="vesper-layout-demo-part"><strong>Top-left</strong></Stack>
        <Spacer />
        <Stack w="hug" justify="end" align="end" className="vesper-layout-demo-part"><strong>Bottom-right</strong></Stack>
      </Row>

      <Label>Asymmetric split: 200px sidebar + fill content area</Label>
      <Row h={200} gap={0} contain className="vesper-layout-demo-box">
        <Stack w={200} overflow="scroll-y" gap={1} className="vesper-layout-demo-part">
          {['Item 1', 'Item 2', 'Item 3'].map((item, i) => (
            <Badge key={i} variant="outline">{item}</Badge>
          ))}
        </Stack>
        <Stack w="fill" overflow="scroll-y" className="vesper-layout-demo-part">
          <TypographyMuted>Main content fills the remaining space</TypographyMuted>
          {Array.from({ length: 10 }, (_, i) => <TypographyMuted key={i}>Content line {i + 1}</TypographyMuted>)}
        </Stack>
      </Row>

      <Label>The app's frame, two ways: tabs on top, or Aurora's rail at the side with a toolbar footer</Label>
      <Row>
        <Button size="sm" variant={rail ? 'outline' : 'primary'} onClick={() => setRail(false)}>Tabs on top</Button>
        <Button size="sm" variant={rail ? 'primary' : 'outline'} onClick={() => setRail(true)}>Rail at the side</Button>
      </Row>
      <Frame rail={rail} />
    </Stack>
  );
}

const PAGES = [['home', 'home', 'Home'], ['chat', 'bot', 'Chat'], ['notes', 'note', 'Scratchpad'], ['music', 'music', 'Music'], ['studio', 'layers', 'UI Studio'], ['settings', 'settings', 'Settings']];

/** A little app: the tabs across the top, or a rail of icons on the right
 *  (notifications first) with a footer of actions — Aurora's frame. */
function Frame({ rail }: { rail: boolean }) {
  const [page, setPage] = useState('chat');
  const name = PAGES.find(([v]) => v === page)?.[2];
  const tabs = (
    <Tabs value={page} onValueChange={setPage} orientation={rail ? 'vertical' : 'horizontal'}>
      <TabsList>{PAGES.map(([value, icon, label]) => (rail
        ? <TabsTrigger key={value} value={value} icon={icon} label={label} />
        : <TabsTrigger key={value} value={value}>{label}</TabsTrigger>))}</TabsList>
    </Tabs>
  );
  return (
    <Stack gap={0} h={320} contain className="vesper-layout-demo-box">
      {!rail && <Row h={48} gap={3} className="vesper-layout-demo-part"><strong>vesper</strong><Row scroll w="fill">{tabs}</Row></Row>}
      <Row gap={0} h="fill" align="stretch">
        <Stack w="fill" overflow="scroll" className="vesper-layout-demo-part"><strong>{name}</strong><TypographyMuted>the view fills the room left by the bars</TypographyMuted></Stack>
        {rail && (
          <Stack w="hug" gap={2} align="center" overflow="scroll-y" className="vesper-layout-demo-part">
            <Button iconOnly variant="ghost" icon="sparkles" title="Notifications" />
            {tabs}
          </Stack>
        )}
      </Row>
      <Row h={rail ? 44 : 28} className="vesper-layout-demo-part">
        {rail ? (
          <ButtonGroup variant="toolbar" ariaLabel="Actions">
            <Button iconOnly variant="ghost" icon="user" title="Switch user" />
            <Button iconOnly variant="ghost" icon="moon" title="Day / night" />
            <Button iconOnly variant="ghost" icon="split" title="Split view" />
            <Button iconOnly variant="ghost" icon="refresh" title="Reload" />
            <ButtonGroupSeparator />
            <Button iconOnly variant="ghost" icon="plus" title={`New in ${name}`} />
            <Button iconOnly variant="ghost" icon="search" title={`Find in ${name}`} />
          </ButtonGroup>
        ) : <TypographyMuted>footer</TypographyMuted>}
        <Spacer />
        <TypographyMuted>CPU 17% · RAM 16/31 GB · GPU 11/16 GB</TypographyMuted>
      </Row>
    </Stack>
  );
}
