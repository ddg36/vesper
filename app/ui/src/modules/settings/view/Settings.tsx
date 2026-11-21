// Settings categories use the shared Sidebar basic, never a local navigation primitive.
// Only the selected category mounts; the rail stays visible while content scrolls.
import { TypographyH3 } from '/ui/components/basics/typography/Typography.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import {
  SidebarProvider, Sidebar, SidebarHeader, SidebarTrigger, SidebarContent,
  SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuItem, SidebarMenuButton,
  SidebarSubMenu, SidebarSubMenuButton,
} from '/ui/components/basics/sidebar/Sidebar.tsx';
import { t } from '../../../i18n';
import { usePlace } from '../../../place';
import { useEffect, useState } from 'preact/hooks';
import { onNavigate, takeLink } from '../../../navigate';
import { Appearance } from './appearance/Appearance';
import { ComfyUISettings } from './comfyui/ComfyUISettings';
import { ConsoleLooks } from './ConsoleLooks';
import { Devices } from './Devices';
import { Language } from './Language';
import { Learning } from './Learning';
import { McpServers } from './McpServers';
import { McpGatewayAccess } from './McpGatewayAccess';
import { McpPiPermissions } from './McpPiPermissions';
import { McpHost } from './McpHost';
import { PcLink } from './PcLink';
import { TextModes } from './TextModes';
import { Rules } from './Rules';
import { PermissionHistory } from './PermissionHistory';
import { AuroraToolPermissions } from './AuroraToolPermissions';
import { AuroraConnection } from './AuroraConnection';
import { Integrations } from './Integrations';
import { AppSync } from './AppSync';
import './settings.css';
import { onAPhone } from '../scripts/pclink';

type Category = 'app-sync' | 'integrations' | 'appearance' | 'comfyui' | 'consoles' | 'learning' | 'language' | 'text-modes' | 'security' | 'permissions' | 'history' | 'devices' | 'mcp' | 'pc';
const categories: { id: Category; icon: string; title: () => string }[] = [
  { id: 'app-sync', icon: 'download', title: () => t('app_sync.title') },
  { id: 'integrations', icon: 'plug', title: () => t('settings.integrations.browser_title') },
  { id: 'appearance', icon: 'palette', title: () => t('appearance.title') },
  { id: 'comfyui', icon: 'image', title: () => t('comfyui.title', 'ComfyUI Settings') },
  { id: 'consoles', icon: 'terminal', title: () => t('consoles.title') },
  { id: 'learning', icon: 'brain', title: () => t('learning.title') },
  { id: 'language', icon: 'globe', title: () => t('language.title') },
  { id: 'text-modes', icon: 'type', title: () => t('text_modes.title', 'Text Modes') },
  { id: 'security', icon: 'lock', title: () => t('settings.security') },
  { id: 'permissions', icon: 'lock', title: () => t('settings.permissions') },
  { id: 'history', icon: 'clock', title: () => t('settings.audit_title') },
  { id: 'devices', icon: 'settings', title: () => t('devices.title') },
  { id: 'mcp', icon: 'cpu', title: () => t('mcp.title') },
  { id: 'pc', icon: 'globe', title: () => t('pclink.title') },
];
const visible = () => categories.filter(item => item.id !== 'pc' || onAPhone());
const MCP_SECTIONS = ['connections', 'servers'] as const;
type McpSection = typeof MCP_SECTIONS[number];

export function Settings() {
  const [chosen, setChosen] = usePlace<Category>('settings.category', 'appearance',
    v => categories.some(item => item.id === v));
  const [appearanceExpanded, setAppearanceExpanded] = usePlace('settings.appearance.expanded', true, v => typeof v === 'boolean');
  const [securityExpanded, setSecurityExpanded] = usePlace('settings.security.expanded', true, v => typeof v === 'boolean');
  const [controlOwner, setControlOwner] = usePlace('settings.control.owner', 'vesper', v => ['vesper','pi','aurora','browser'].includes(v));
  const [mcpExpanded, setMcpExpanded] = usePlace('settings.mcp.expanded', true, v => typeof v === 'boolean');
  const [mcpSection, setMcpSection] = usePlace<McpSection>('settings.mcp.section', 'connections',
    v => MCP_SECTIONS.some(section => section === v));
  const [mcpClientId, setMcpClientId] = useState('');
  useEffect(() => {
    const open = () => {
      const link = takeLink('settings');
      if (link?.id === 'app-sync') setChosen('app-sync');
      if (link?.id === 'mcp-permissions') {
        setMcpClientId(link.data?.mcpClientId ?? '');
        setSecurityExpanded(true);
        setControlOwner('aurora');
        setChosen('permissions');
      }
    };
    open();
    return onNavigate(link => { if (link.view === 'settings') open(); });
  }, []);
  const items = visible().filter(item => !['text-modes', 'permissions', 'history', 'devices'].includes(item.id));
  // Nested destinations remain routable even when hidden from the top-level menu.
  const active = visible().find(item => item.id === chosen) ?? items[0];
  const render = () => {
    switch (active.id) {
      case 'app-sync': return <AppSync />;
      case 'integrations': return <Integrations />;
      case 'appearance': return <Appearance />;
      case 'comfyui': return <ComfyUISettings />;
      case 'consoles': return <ConsoleLooks />;
      case 'learning': return <Learning />;
      case 'language': return <Language />;
      case 'text-modes': return <TextModes />;
      case 'security':
      case 'permissions': {
        if (controlOwner === 'aurora') return <Stack gap={3}>
          <McpPiPermissions requestedClientId={mcpClientId} />
          <AuroraToolPermissions />
          <Collapsible>
            <CollapsibleTrigger>{t('mcp.gateway_access_title')}</CollapsibleTrigger>
            <CollapsibleContent><McpGatewayAccess /></CollapsibleContent>
          </Collapsible>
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
      case 'devices': return <Devices />;
      case 'mcp': return mcpSection === 'servers' ? <McpServers connections /> : <Stack gap={3}>
        <McpHost />
        <Collapsible>
          <CollapsibleTrigger>{t('settings.aurora_connection.title')}</CollapsibleTrigger>
          <CollapsibleContent><AuroraConnection /></CollapsibleContent>
        </Collapsible>
      </Stack>;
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
                <SidebarMenuButton icon={item.icon} active={active.id === item.id || (item.id === 'appearance' && active.id === 'text-modes') || (item.id === 'security' && ['permissions', 'history', 'devices'].includes(active.id))}
                  expanded={item.id === 'appearance' ? appearanceExpanded : item.id === 'security' ? securityExpanded : item.id === 'mcp' ? mcpExpanded : undefined}
                  onClick={() => {
                    if (item.id === 'appearance') setAppearanceExpanded(v => !v);
                    if (item.id === 'security') setSecurityExpanded(v => !v);
                    if (item.id === 'mcp') setMcpExpanded(v => active.id !== 'mcp' || !v);
                    setChosen(item.id === 'security' ? 'permissions' : item.id);
                  }}>{item.title()}</SidebarMenuButton>
                {item.id === 'appearance' && appearanceExpanded && <SidebarSubMenu label={item.title()}>
                  <SidebarSubMenuButton active={active.id === 'appearance'} onClick={() => setChosen('appearance')}>{t('settings.general')}</SidebarSubMenuButton>
                  <SidebarSubMenuButton active={active.id === 'text-modes'} onClick={() => setChosen('text-modes')}>{t('text_modes.title', 'Text Modes')}</SidebarSubMenuButton>
                </SidebarSubMenu>}
                {item.id === 'security' && securityExpanded && <SidebarSubMenu label={item.title()}>
                  <SidebarSubMenuButton active={active.id === 'security' || active.id === 'permissions'} onClick={() => setChosen('permissions')}>{t('settings.permissions')}</SidebarSubMenuButton>
                  <SidebarSubMenuButton active={active.id === 'history'} onClick={() => setChosen('history')}>{t('settings.audit_title')}</SidebarSubMenuButton>
                  <SidebarSubMenuButton active={active.id === 'devices'} onClick={() => setChosen('devices')}>{t('devices.title')}</SidebarSubMenuButton>
                </SidebarSubMenu>}
                {item.id === 'mcp' && mcpExpanded && <SidebarSubMenu label={item.title()}>
                  {MCP_SECTIONS.map(section => <SidebarSubMenuButton key={section}
                    active={active.id === 'mcp' && mcpSection === section}
                    onClick={() => { setMcpSection(section); setChosen('mcp'); }}>{t('settings.mcp_section_' + section)}</SidebarSubMenuButton>)}
                </SidebarSubMenu>}
              </SidebarMenuItem>)}
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>
      </Sidebar>
      <Stack gap={3} grow h="fill" overflow="scroll-y" className="vesper-settings-detail" key={active.id === 'mcp' ? `mcp-${mcpSection}` : active.id}>
        <TypographyH3>{active.id === 'mcp' ? t('settings.mcp_section_' + mcpSection) : active.title()}</TypographyH3>
        {['security', 'permissions', 'history', 'devices'].includes(active.id) && <Stack gap={2}>
          <Tabs value={controlOwner} onValueChange={setControlOwner}>
            <TabsList variant="underline" size="sm">
              {(['vesper','pi','aurora','browser'] as const).map(name => <TabsTrigger key={name} value={name}>{t(`settings.owner_${name}`)}</TabsTrigger>)}
            </TabsList>
          </Tabs>
          <TypographyMuted>{t(`settings.owner_${controlOwner}_hint`)}</TypographyMuted>
          {active.id === 'devices' && controlOwner !== 'vesper' && <TypographyMuted>{t('settings.devices_scope_note')}</TypographyMuted>}
          {active.id === 'history' && controlOwner !== 'vesper' && <TypographyMuted>{t('settings.history_scope_note')}</TypographyMuted>}
        </Stack>}
        {render()}
      </Stack>
    </Row>
  </SidebarProvider>;
}
