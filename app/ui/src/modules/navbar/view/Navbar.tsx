// Frame: top bar with the tabs and the logged-in user, or the tabs as a
// rail at one side (NavRail, where the person put them: navigation.ts).
// Logout is core auth (/api/auth).
import { useEffect, useRef } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { api } from '../../../api';
import { t } from '../../../i18n';
import { useMenu } from '../../../menu';
import { setNavPlace, tabIcon, useNavPlace } from '../../../navigation';
import { Notifications } from './Notifications';
import './navbar.css';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Navbar({ tabs, active, onSelect, userName, onPalette }: {
  tabs: string[];
  active: string;
  onSelect: (tab: string) => void;
  userName: string;
  onPalette: () => void;
}) {
  const logout = async () => {
    await api('/auth/logout', undefined, 'POST');
    location.reload();
  };
  const nav = useNavPlace();
  const tabRail = useRef<HTMLElement>(null);
  // The tabs stay a horizontal wheel-scroll strip even in a narrow split pane.
  // Keep the selected tab visible when navigation changes from another module.
  useEffect(() => {
    if (nav.place !== 'top') return;
    const rail = tabRail.current;
    const current = rail?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!rail || !current) return;
    const visible = rail.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    const padding = 12;
    if (item.left < visible.left + padding) rail.scrollLeft -= visible.left + padding - item.left;
    else if (item.right > visible.right - padding) rail.scrollLeft += item.right - visible.right + padding;
  }, [active, nav.place]);
  // Right-click on the tabs: where they sit (on top, or a rail at one side).
  useMenu('tabs', () => (
    <>
      <DropdownMenuLabel>{t('nav.menu.tabs')}</DropdownMenuLabel>
      <DropdownMenuRadioItem checked={nav.place === 'top'} onClick={() => setNavPlace({ place: 'top' })}>{t('nav.menu.top')}</DropdownMenuRadioItem>
      <DropdownMenuRadioItem checked={nav.place === 'side'} onClick={() => setNavPlace({ place: 'side' })}>{t('nav.menu.side')}</DropdownMenuRadioItem>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{t('nav.menu.rail_side')}</DropdownMenuLabel>
      <DropdownMenuRadioItem checked={nav.side === 'right'} onClick={() => setNavPlace({ side: 'right' })}>{t('nav.menu.right')}</DropdownMenuRadioItem>
      <DropdownMenuRadioItem checked={nav.side === 'left'} onClick={() => setNavPlace({ side: 'left' })}>{t('nav.menu.left')}</DropdownMenuRadioItem>
    </>
  ));
  return (
    <Row as="header" gap={3} data-surface="nav" className="vesper-navbar">
      <strong>vesper</strong>
      {nav.place === 'top' ? (
        <Row scroll grow elRef={tabRail} data-menu="tabs" className="vesper-desktop-tabs">
          <Tabs value={active} onValueChange={onSelect}>
            <TabsList variant="underline">
              {tabs.map(tab => <TabsTrigger key={tab} value={tab}>{t(`tabs.${tab}`)}</TabsTrigger>)}
            </TabsList>
          </Tabs>
        </Row>
      ) : <Spacer />}
      <Button iconOnly size="sm" variant="ghost" icon="search" title={t('palette.open')} onClick={onPalette} />
      <Notifications />
      {/* The person: a menu, so logging out is a choice, not a stray click. */}
      <DropdownMenu>
        <DropdownMenuTrigger>
          <Button size="sm" variant="ghost" icon="user" title={userName} className="vesper-navbar-user">{userName}<Icon name="chevronDown" size={14} /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>{userName}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="settings" onClick={() => onSelect('settings')}>{t('tabs.settings')}</DropdownMenuItem>
          <DropdownMenuItem icon="search" onClick={onPalette}>{t('palette.open')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem danger icon="logOut" onClick={logout}>{t('login.logout')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Row>
  );
}

/** The tabs as a rail of icons at one side of the app (Aurora's), when the
 *  person put them there; each name shows on hover. Right-click: the same
 *  menu as the tabs on top. */
export function NavRail({ tabs, active, onSelect, side }: {
  tabs: string[];
  active: string;
  onSelect: (tab: string) => void;
  side: 'right' | 'left';
}) {
  return (
    <Stack as="nav" w="hug" h="fill" gap={0} overflow="scroll-y" data-menu="tabs" data-surface="nav" data-side={side} aria-label={t('nav.menu.tabs')} className="vesper-navrail">
      <Tabs value={active} onValueChange={onSelect} orientation="vertical" edge={side === 'right' ? 'end' : 'start'}>
        <TabsList>{tabs.map(tab => <TabsTrigger key={tab} value={tab} icon={tabIcon(tab)} label={t(`tabs.${tab}`)} />)}</TabsList>
      </Tabs>
    </Stack>
  );
}
