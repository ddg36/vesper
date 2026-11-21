import { useState } from 'preact/hooks';
import { SidebarProvider, Sidebar, SidebarTrigger, SidebarHeader, SidebarFooter, SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarMenuActions, SidebarMenuAction, SidebarSubMenu, SidebarSubMenuButton } from './Sidebar.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

const ITEMS = [
  { icon: 'inbox', label: 'Dashboard', description: 'aurora' },
  { icon: 'check', label: 'Tasks', description: 'music' },
  { icon: 'bookmark', label: 'Saved' },
];

export function Demo() {
  const [active, setActive] = useState('Dashboard');
  const [settingsExpanded, setSettingsExpanded] = useState(true);

  return <Stack gap={4} align="start">
    {/* Classic with text logo */}
    <SidebarProvider storageKey="vesper-demo-classic">
      <Row gap={0} contain className="vesper-sidebar-demo-shell">
        <Sidebar variant="classic" logo="text">
          <SidebarHeader logo="text">
            <SidebarTrigger />
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Navigation</SidebarGroupLabel>
              <SidebarMenu>
                {ITEMS.map(it => (
                  <SidebarMenuItem key={it.label}>
                    <SidebarMenuButton icon={it.icon} active={active === it.label} description={it.description} onClick={() => setActive(it.label)}>{it.label}</SidebarMenuButton>
                    <SidebarMenuActions>
                      <SidebarMenuAction icon="edit" label="Rename" onClick={() => {}} />
                      <SidebarMenuAction icon="package" label="Archive" onClick={() => {}} />
                    </SidebarMenuActions>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>
            <SidebarMenuButton icon="close">Log out</SidebarMenuButton>
          </SidebarFooter>
        </Sidebar>
        <Row gap={0} justify="center" className="vesper-sidebar-demo-main">Classic: <strong>{active}</strong></Row>
      </Row>
    </SidebarProvider>

    {/* Icon logo */}
    <SidebarProvider storageKey="vesper-demo-icon">
      <Row gap={0} contain className="vesper-sidebar-demo-shell">
        <Sidebar variant="classic" logo="icon">
          <SidebarHeader logo="icon">
            <SidebarTrigger />
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Navigation</SidebarGroupLabel>
              <SidebarMenu>
                {ITEMS.map(it => (
                  <SidebarMenuItem key={it.label}>
                    <SidebarMenuButton icon={it.icon} active={active === it.label} description={it.description} onClick={() => setActive(it.label)}>{it.label}</SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <Row gap={0} justify="center" className="vesper-sidebar-demo-main">Icon logo</Row>
      </Row>
    </SidebarProvider>

    {/* Initial logo */}
    <SidebarProvider storageKey="vesper-demo-initial">
      <Row gap={0} contain className="vesper-sidebar-demo-shell">
        <Sidebar variant="classic" logo="initial">
          <SidebarHeader logo="initial">
            <SidebarTrigger />
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Navigation</SidebarGroupLabel>
              <SidebarMenu>
                {ITEMS.map(it => (
                  <SidebarMenuItem key={it.label}>
                    <SidebarMenuButton icon={it.icon} active={active === it.label} description={it.description} onClick={() => setActive(it.label)}>{it.label}</SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <Row gap={0} justify="center" className="vesper-sidebar-demo-main">Initial logo</Row>
      </Row>
    </SidebarProvider>

    {/* Minimal */}
    <SidebarProvider storageKey="vesper-demo-minimal">
      <Row gap={0} contain className="vesper-sidebar-demo-shell">
        <Sidebar variant="minimal" logo="none">
          <SidebarContent>
            <SidebarMenu>
              {ITEMS.map(it => (
                <SidebarMenuItem key={it.label}>
                  <SidebarMenuButton icon={it.icon} active={active === it.label} onClick={() => setActive(it.label)}>{it.label}</SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarContent>
        </Sidebar>
        <Row gap={0} justify="center" className="vesper-sidebar-demo-main">Minimal</Row>
      </Row>
    </SidebarProvider>

    {/* Settings: a compact desktop preferences rail. */}
    <SidebarProvider storageKey="vesper-demo-settings">
      <Row gap={0} contain className="vesper-sidebar-demo-shell">
        <Sidebar variant="settings" logo="none">
          <SidebarHeader logo="none"><SidebarTrigger /></SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Preferences</SidebarGroupLabel>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton icon="palette" active={active === 'Appearance' || active === 'Text Modes'} expanded={settingsExpanded} onClick={() => { setSettingsExpanded(v => !v); setActive('Appearance'); }}>Appearance</SidebarMenuButton>
                  {settingsExpanded && <SidebarSubMenu label="Appearance">
                    <SidebarSubMenuButton active={active === 'Appearance'} onClick={() => setActive('Appearance')}>General</SidebarSubMenuButton>
                    <SidebarSubMenuButton active={active === 'Text Modes'} onClick={() => setActive('Text Modes')}>Text Modes</SidebarSubMenuButton>
                  </SidebarSubMenu>}
                </SidebarMenuItem>
                {[{ icon: 'terminal', label: 'Terminals' }, { icon: 'cpu', label: 'MCP Servers' }].map(it => <SidebarMenuItem key={it.label}>
                  <SidebarMenuButton icon={it.icon} active={active === it.label} onClick={() => setActive(it.label)}>{it.label}</SidebarMenuButton>
                </SidebarMenuItem>)}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <Row gap={0} justify="center" className="vesper-sidebar-demo-main">Settings: <strong>{active}</strong></Row>
      </Row>
    </SidebarProvider>

    {/* Floating */}
    <SidebarProvider storageKey="vesper-demo-floating">
      <Row gap={0} contain className="vesper-sidebar-demo-shell">
        <Sidebar variant="floating" logo="icon">
          <SidebarHeader logo="icon">
            <SidebarTrigger />
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Navigation</SidebarGroupLabel>
              <SidebarMenu>
                {ITEMS.map(it => (
                  <SidebarMenuItem key={it.label}>
                    <SidebarMenuButton icon={it.icon} active={active === it.label} description={it.description} onClick={() => setActive(it.label)}>{it.label}</SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <Row gap={0} justify="center" className="vesper-sidebar-demo-main">Floating (overlay)</Row>
      </Row>
    </SidebarProvider>
  </Stack>;
}
