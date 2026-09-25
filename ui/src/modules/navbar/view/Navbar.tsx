// Frame: top bar with the tabs and the logged-in user. Logout is core auth
// (/api/auth).
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { api } from '../../../api';
import { t } from '../../../i18n';
import { Notifications } from './Notifications';
import './navbar.css';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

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
  return (
    <Row as="header" gap={3} className="vesper-navbar">
      <strong>vesper</strong>
      <Row scroll grow>
        <Tabs value={active} onValueChange={onSelect}>
          <TabsList>
            {tabs.map(tab => <TabsTrigger key={tab} value={tab}>{t(`tabs.${tab}`)}</TabsTrigger>)}
          </TabsList>
        </Tabs>
      </Row>
      <Button iconOnly size="sm" variant="ghost" icon="search" title={t('palette.open')} onClick={onPalette} />
      <Notifications />
      <span class="vesper-navbar-user">{userName}</span>
      <Button size="sm" icon="user" onClick={logout}>{t('login.logout')}</Button>
    </Row>
  );
}
