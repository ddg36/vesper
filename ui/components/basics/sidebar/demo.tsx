import { useState } from 'preact/hooks';
import { SidebarProvider, Sidebar, SidebarTrigger, SidebarHeader, SidebarFooter, SidebarContent, SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarMenuActions, SidebarMenuAction } from './Sidebar.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

const ITEMS = [
  { icon: 'inbox', label: 'Dashboard', description: 'aurora' },
  { icon: 'check', label: 'Tasks', description: 'music' },
  { icon: 'bookmark', label: 'Saved' },
];

export function Demo() {
  const [active, setActive] = useState('Dashboard');

  return <SidebarProvider>
      <Row gap={0} className="vesper-sidebar-demo-shell">
        <Sidebar>
          <SidebarHeader>
            <strong class="vesper-sidebar-demo-logo">vesper</strong>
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
        <Row gap={0} justify="center" className="vesper-sidebar-demo-main">Content: <strong>{active}</strong></Row>
      </Row>
    </SidebarProvider>
  ;
}
