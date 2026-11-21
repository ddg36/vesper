import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted, TypographySmall } from '/ui/components/basics/typography/Typography.tsx';
import { useState } from 'preact/hooks';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './Tabs.tsx';

function Draft() {
  const [text, setText] = useState('');
  return <input class="vesper-tabs-demo-input" value={text} placeholder="Type, switch tab, come back" onInput={(e: any) => setText(e.currentTarget.value)} />;
}

function Classic() {
  return (
    <Tabs defaultValue="account" className="vesper-tabs-demo">
      <TabsList variant="default">
        <TabsTrigger value="account">Account</TabsTrigger>
        <TabsTrigger value="password">Password</TabsTrigger>
        <TabsTrigger value="nested">Nested</TabsTrigger>
        <TabsTrigger value="team" disabled>Team</TabsTrigger>
      </TabsList>
      <TabsContent value="account" forceMount>
        <p class="vesper-tabs-demo-text">Kept mounted (forceMount): what you type here survives a tab switch.</p>
        <Draft />
      </TabsContent>
      <TabsContent value="password">
        <p class="vesper-tabs-demo-text">Unmounted while hidden (the default).</p>
      </TabsContent>
      <TabsContent value="nested">
        <Tabs defaultValue="a">
          <TabsList variant="pill">
            <TabsTrigger value="a">Inner A</TabsTrigger>
            <TabsTrigger value="b">Inner B</TabsTrigger>
          </TabsList>
          <TabsContent value="a"><p class="vesper-tabs-demo-text">Inner tabs keep their own state.</p></TabsContent>
          <TabsContent value="b"><p class="vesper-tabs-demo-text">Inner B.</p></TabsContent>
        </Tabs>
      </TabsContent>
    </Tabs>
  );
}

const RAIL = [['home', 'home', 'Home'], ['chat', 'bot', 'Chat'], ['notes', 'note', 'Scratchpad'], ['music', 'music', 'Music'], ['studio', 'layers', 'UI Studio']];

function VariantShow({ title, variant }: { title: string; variant: any }) {
  return (
    <Stack gap={2}>
      <TypographySmall style={{ opacity: 0.7 }}>{title}</TypographySmall>
      <Tabs defaultValue="account">
        <TabsList variant={variant}>
          <TabsTrigger value="account">Account</TabsTrigger>
          <TabsTrigger value="password">Password</TabsTrigger>
          <TabsTrigger value="team" count={7}>Team</TabsTrigger>
        </TabsList>
      </Tabs>
    </Stack>
  );
}

function VesperReplica() {
  return (
    <Stack gap={3}>
      <TypographySmall>Réplica exacta del header de tu screenshot 2</TypographySmall>
      {/* Row 1: topbar */}
      <Tabs defaultValue="ui">
        <TabsList variant="topbar">
          <TabsTrigger value="home">Home</TabsTrigger>
          <TabsTrigger value="chat">Chat</TabsTrigger>
          <TabsTrigger value="scratch">Scratchpad</TabsTrigger>
          <TabsTrigger value="wiki">Wiki</TabsTrigger>
          <TabsTrigger value="editor">Editor</TabsTrigger>
          <TabsTrigger value="ui">UI Studio</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
      </Tabs>
      {/* Row 2: secondary with counts */}
      <Tabs defaultValue="basics">
        <TabsList variant="secondary">
          <TabsTrigger value="ws">Workspace</TabsTrigger>
          <TabsTrigger value="basics" count={67}>Basics</TabsTrigger>
          <TabsTrigger value="orn" count={1}>Ornaments</TabsTrigger>
          <TabsTrigger value="bg" count={2}>Backgrounds</TabsTrigger>
          <TabsTrigger value="skins" count={7}>Skins</TabsTrigger>
          <TabsTrigger value="bp" count={2}>Blueprints</TabsTrigger>
          <TabsTrigger value="ai" count={2}>AiChat</TabsTrigger>
        </TabsList>
      </Tabs>
      {/* Row 3: segmented */}
      <Tabs defaultValue="def">
        <TabsList variant="segmented">
          <TabsTrigger value="def">Default</TabsTrigger>
          <TabsTrigger value="goth">Gothic</TabsTrigger>
          <TabsTrigger value="luna">Luna</TabsTrigger>
          <TabsTrigger value="neb">Nebula</TabsTrigger>
          <TabsTrigger value="scan">Scanlines</TabsTrigger>
          <TabsTrigger value="corn">Corners</TabsTrigger>
          <TabsTrigger value="pulse">Pulse rings</TabsTrigger>
          <TabsTrigger value="circ">Circuit</TabsTrigger>
        </TabsList>
      </Tabs>
    </Stack>
  );
}

export function Demo() {
  return (
    <Stack gap={6}>
      <Classic />
      <VesperReplica />
      <Stack gap={4}>
        <TypographySmall>All variants</TypographySmall>
        <VariantShow title="default (old, compat)" variant="default" />
        <VariantShow title="pill – for secondary nav (Basics 67)" variant="pill" />
        <VariantShow title="topbar – main nav like Home/Chat/UI Studio" variant="topbar" />
        <VariantShow title="secondary – with counts" variant="secondary" />
        <VariantShow title="segmented – Default/Gothic/Luna..." variant="segmented" />
        <VariantShow title="underline – CLEAN replacement for feita (recomendada amor)" variant="underline" />
        <VariantShow title="line – underline with accent animation" variant="line" />
        <VariantShow title="soft – accent tint" variant="soft" />
        <VariantShow title="ghost" variant="ghost" />
        <VariantShow title="minimal" variant="minimal" />
        <VariantShow title="enclosed – file tabs" variant="enclosed" />
        <VariantShow title="floating – card" variant="floating" />
      </Stack>

      <Stack gap={3}>
        <TypographyMuted>Sizes</TypographyMuted>
        <Row gap={2} align="center">
          <Tabs defaultValue="a"><TabsList variant="pill" size="sm"><TabsTrigger value="a">Small</TabsTrigger><TabsTrigger value="b">Tab</TabsTrigger></TabsList></Tabs>
          <Tabs defaultValue="a"><TabsList variant="pill" size="md"><TabsTrigger value="a">Medium</TabsTrigger><TabsTrigger value="b">Tab</TabsTrigger></TabsList></Tabs>
          <Tabs defaultValue="a"><TabsList variant="pill" size="lg"><TabsTrigger value="a">Large</TabsTrigger><TabsTrigger value="b">Tab</TabsTrigger></TabsList></Tabs>
        </Row>
      </Stack>

      <Row gap={3} align="start">
        <Tabs orientation="vertical" defaultValue="chat">
          <TabsList>{RAIL.map(([value, icon, label]) => <TabsTrigger key={value} value={value} icon={icon} label={label} />)}</TabsList>
        </Tabs>
        <TypographyMuted>orientation="vertical" with icon-only tabs: a rail. Each name shows on hover.</TypographyMuted>
      </Row>
      <Row gap={3} align="start" justify="end">
        <TypographyMuted>edge="end": a rail on the right carries the mark on its outer edge.</TypographyMuted>
        <Tabs orientation="vertical" edge="end" defaultValue="music">
          <TabsList>{RAIL.map(([value, icon, label]) => <TabsTrigger key={value} value={value} icon={icon} label={label} />)}</TabsList>
        </Tabs>
      </Row>
    </Stack>
  );
}
