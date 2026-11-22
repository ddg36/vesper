// Settings categories use the shared Sidebar basic, never a local navigation primitive.
// Only the selected category mounts; the rail stays visible while content scrolls.
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '/ui/components/basics/accordion/Accordion.tsx';
import { TypographyH3, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '/ui/components/basics/collapsible/Collapsible.tsx';
import {
  SidebarProvider, Sidebar, SidebarHeader, SidebarTrigger, SidebarContent,
  SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuItem, SidebarMenuButton,
  SidebarSubMenu, SidebarSubMenuButton,
} from '/ui/components/basics/sidebar/Sidebar.tsx';
import { t } from '../../../i18n';
import { recall, usePlace } from '../../../place';
import { useEffect } from 'preact/hooks';
import { onNavigate, takeLink } from '../../../navigate';
import { Appearance } from './appearance/Appearance';
import { ComfyUISettings } from './comfyui/ComfyUISettings';
import { ConsoleLooks } from './ConsoleLooks';
import { Devices } from './Devices';
import { Language } from './Language';
import { Learning } from './Learning';
import { McpServers } from './McpServers';
import { McpGatewayAccess } from './McpGatewayAccess';
import { McpClientPermissions } from './McpClientPermissions';
import { McpHost } from './McpHost';
import { PcLink } from './PcLink';
import { TextModes } from './TextModes';
import { Rules } from './Rules';
import { PermissionHistory } from './PermissionHistory';
import { AuroraToolPermissions } from './AuroraToolPermissions';
import { AuroraConnection } from './AuroraConnection';
import { AuroraShare } from './AuroraShare';
import { AppSync } from './AppSync';
import { AppPort } from './AppPort';
import { About } from './About';
import './settings.css';
import { onAPhone } from '../scripts/pclink';

type Category = 'about' | 'app-sync' | 'connections' | 'appearance' | 'comfyui' | 'consoles' | 'learning' | 'language' | 'text-modes' | 'security' | 'permissions' | 'history' | 'pc';
type StoredCategory = Category | 'integrations' | 'devices' | 'mcp';
const categories: { id: Category; icon: string; title: () => string }[] = [
  { id: 'app-sync', icon: 'download', title: () => t('app_sync.title') },
  { id: 'about', icon: 'info', title: () => t('about.title') },
  { id: 'connections', icon: 'plug', title: () => t('settings.connections_title') },
  { id: 'appearance', icon: 'palette', title: () => t('appearance.title') },
  { id: 'comfyui', icon: 'image', title: () => t('comfyui.title', 'ComfyUI Settings') },
  { id: 'consoles', icon: 'terminal', title: () => t('consoles.title') },
  { id: 'learning', icon: 'brain', title: () => t('learning.title') },
  { id: 'language', icon: 'globe', title: () => t('language.title') },
  { id: 'text-modes', icon: 'type', title: () => t('text_modes.title', 'Text Modes') },
  { id: 'security', icon: 'lock', title: () => t('settings.security') },
  { id: 'permissions', icon: 'lock', title: () => t('settings.permissions') },
  { id: 'history', icon: 'clock', title: () => t('settings.audit_title') },
  { id: 'pc', icon: 'globe', title: () => t('pclink.title') },
];
const visible = () => categories.filter(item => item.id !== 'pc' || onAPhone());
const CONNECTION_SECTIONS = ['clients', 'servers', 'devices', 'gateway', 'diagnostics'] as const;
type ConnectionSection = typeof CONNECTION_SECTIONS[number];
type StoredConnectionSection = ConnectionSection | 'extensions';
const isConnectionSection = (value: unknown): value is ConnectionSection =>
  CONNECTION_SECTIONS.some(section => section === value);
const isLegacyConnection = (value: unknown): value is 'integrations' | 'devices' | 'mcp' =>
  value === 'integrations' || value === 'devices' || value === 'mcp';

function previousSections(category: StoredCategory): ConnectionSection[] {
  if (category === 'devices') return ['devices'];
  if (category === 'mcp') {
    const section = recall<string>('settings.mcp.section', 'connections');
    if (section === 'clients' || section === 'servers') return [section];
  }
  return [];
}

function Connections({ expanded, onExpandedChange }: {
  expanded: ConnectionSection[];
  onExpandedChange: (sections: ConnectionSection[]) => void;
}) {
  return <Stack gap={3}>
    <AppPort />
    <McpHost />
    <Accordion multiple value={expanded}
      onValueChange={sections => onExpandedChange(Array.isArray(sections) ? sections.filter(isConnectionSection) : [])}>
      <AccordionItem value="devices">
        <AccordionTrigger>{t('devices.title')}</AccordionTrigger>
        <AccordionContent><Devices /></AccordionContent>
      </AccordionItem>
      <AccordionItem value="clients">
        <AccordionTrigger>{t('settings.mcp_section_permissions')}</AccordionTrigger>
        <AccordionContent><McpClientPermissions /></AccordionContent>
      </AccordionItem>
      <AccordionItem value="servers">
        <AccordionTrigger>{t('settings.mcp_section_servers')}</AccordionTrigger>
        <AccordionContent><McpServers connections /></AccordionContent>
      </AccordionItem>
      <AccordionItem value="gateway">
        <AccordionTrigger>{t('mcp.gateway_access_title')}</AccordionTrigger>
        <AccordionContent><McpGatewayAccess /></AccordionContent>
      </AccordionItem>
      <AccordionItem value="diagnostics">
        <AccordionTrigger>{t('settings.connections_diagnostics')}</AccordionTrigger>
        <AccordionContent><AuroraConnection /></AccordionContent>
      </AccordionItem>
    </Accordion>
    <Accordion>
      <AccordionItem value="advanced">
        <AccordionTrigger>{t('settings.connections_advanced')}</AccordionTrigger>
        <AccordionContent><AuroraShare /></AccordionContent>
      </AccordionItem>
    </Accordion>
  </Stack>;
}

export function Settings() {
  const [chosen, setChosen] = usePlace<StoredCategory>('settings.category', 'appearance',
    v => isLegacyConnection(v) || categories.some(item => item.id === v));
  const [appearanceExpanded, setAppearanceExpanded] = usePlace('settings.appearance.expanded', true, v => typeof v === 'boolean');
  const [securityExpanded, setSecurityExpanded] = usePlace('settings.security.expanded', true, v => typeof v === 'boolean');
  const [controlOwner, setControlOwner] = usePlace('settings.control.owner', 'vesper', v => ['vesper','pi','aurora','browser'].includes(v));
  const [connectionSections, setConnectionSections] = usePlace<StoredConnectionSection[]>(
    'settings.connections.sections', previousSections(chosen),
    v => Array.isArray(v) && v.every(section => isConnectionSection(section) || section === 'extensions'));
  useEffect(() => {
    const open = () => {
      const id = takeLink('settings')?.id;
      if (id === 'app-sync' || id === 'connections') setChosen(id);
      if (isLegacyConnection(id)) {
        setConnectionSections(sections => [...new Set([...sections.filter(isConnectionSection), ...previousSections(id)])]);
        setChosen('connections');
      }
    };
    open();
    return onNavigate(link => { if (link.view === 'settings') open(); });
  }, []);
  const items = visible().filter(item => !['text-modes', 'permissions', 'history'].includes(item.id));
  // Nested destinations remain routable even when hidden from the top-level menu.
  const active = visible().find(item => item.id === (isLegacyConnection(chosen) ? 'connections' : chosen)) ?? items[0];
  const render = () => {
    switch (active.id) {
      case 'app-sync': return <AppSync />;
      case 'about': return <About />;
      case 'connections': return <Connections expanded={connectionSections.filter(isConnectionSection)} onExpandedChange={setConnectionSections} />;
      case 'appearance': return <Appearance />;
      case 'comfyui': return <ComfyUISettings />;
      case 'consoles': return <ConsoleLooks />;
      case 'learning': return <Learning />;
      case 'language': return <Language />;
      case 'text-modes': return <TextModes />;
      case 'security':
      case 'permissions': {
        if (controlOwner === 'aurora') return <Stack gap={3}>
          <AuroraToolPermissions />
          <Collapsible>
            <CollapsibleTrigger>{t('mcp.external_tools')}</CollapsibleTrigger>
            <CollapsibleContent><Stack gap={3}>
              <McpServers filterCategories />
              <Rules mcp />
            </Stack></CollapsibleContent>
          </Collapsible>
        </Stack>;
        return controlOwner === 'browser' ? <McpServers category="browser" /> : <Rules />;
      }
      case 'history': return <PermissionHistory />;
      case 'pc': return <PcLink />;
    }
  };
  return <SidebarProvider storageKey="vesper.settings.sidebar" compactAt={700} className="vesper-settings">
    <Row gap={3} grow h="fill" align="stretch" className="vesper-settings-workspace">
      <Sidebar variant="settings" logo="none">
        <SidebarHeader logo="none">
          <SidebarGroupLabel>{t('tabs.settings')}</SidebarGroupLabel>
          <SidebarTrigger />
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarMenu>
              {items.map(item => <SidebarMenuItem key={item.id}>
                <SidebarMenuButton icon={item.icon} active={active.id === item.id || (item.id === 'appearance' && active.id === 'text-modes') || (item.id === 'security' && ['permissions', 'history'].includes(active.id))}
                  expanded={item.id === 'appearance' ? appearanceExpanded : item.id === 'security' ? securityExpanded : undefined}
                  onClick={() => {
                    if (item.id === 'appearance') setAppearanceExpanded(v => !v);
                    if (item.id === 'security') setSecurityExpanded(v => !v);
                    setChosen(item.id === 'security' ? 'permissions' : item.id);
                  }}>{item.title()}</SidebarMenuButton>
                {item.id === 'appearance' && appearanceExpanded && <SidebarSubMenu label={item.title()}>
                  <SidebarSubMenuButton active={active.id === 'appearance'} onClick={() => setChosen('appearance')}>{t('settings.general')}</SidebarSubMenuButton>
                  <SidebarSubMenuButton active={active.id === 'text-modes'} onClick={() => setChosen('text-modes')}>{t('text_modes.title', 'Text Modes')}</SidebarSubMenuButton>
                </SidebarSubMenu>}
                {item.id === 'security' && securityExpanded && <SidebarSubMenu label={item.title()}>
                  <SidebarSubMenuButton active={active.id === 'security' || active.id === 'permissions'} onClick={() => setChosen('permissions')}>{t('settings.permissions')}</SidebarSubMenuButton>
                  <SidebarSubMenuButton active={active.id === 'history'} onClick={() => setChosen('history')}>{t('settings.audit_title')}</SidebarSubMenuButton>
                </SidebarSubMenu>}
              </SidebarMenuItem>)}
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <Stack gap={3} grow h="fill" overflow="scroll-y" className="vesper-settings-detail" key={active.id}>
        <TypographyH3>{active.title()}</TypographyH3>
        {['security', 'permissions', 'history'].includes(active.id) && <Stack gap={2}>
          <Tabs value={controlOwner} onValueChange={setControlOwner}>
            <TabsList variant="underline" size="sm">
              {(['vesper','pi','aurora','browser'] as const).map(name => <TabsTrigger key={name} value={name}>{t(`settings.owner_${name}`)}</TabsTrigger>)}
            </TabsList>
          </Tabs>
          <TypographyMuted>{t(`settings.owner_${controlOwner}_hint`)}</TypographyMuted>
          {active.id === 'history' && controlOwner !== 'vesper' && <TypographyMuted>{t('settings.history_scope_note')}</TypographyMuted>}
        </Stack>}
        {render()}
      </Stack>
    </Row>
  </SidebarProvider>;
}
