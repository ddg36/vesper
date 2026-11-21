// Compact phone navigation. Tab state and desktop placement remain owned by App.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '/ui/components/basics/sheet/Sheet.tsx';
import { t } from '../../../i18n';
import { tabIcon } from '../../../navigation';
import { MOBILE_MAIN_TABS, mobileMoreTabs } from '../scripts/mobileTabs';
import './mobile-nav.css';

export function MobileNav({ tabs, active, onSelect }: {
  tabs: string[];
  active: string;
  onSelect: (tab: string) => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTabs = mobileMoreTabs(tabs);
  const moreActive = moreTabs.includes(active);
  const select = (tab: string) => {
    setMoreOpen(false);
    onSelect(tab);
  };

  return (
    <>
      <nav className="vesper-mobile-nav" aria-label={t('nav.menu.tabs')} data-surface="nav">
        {MOBILE_MAIN_TABS.map(tab => (
          <Button key={tab} icon={tabIcon(tab)} variant="ghost"
            className={`vesper-mobile-nav-tab${active === tab ? ' is-active' : ''}`}
            aria-label={t(`tabs.${tab}`)} aria-current={active === tab ? 'page' : undefined}
            onClick={() => select(tab)}>{t(`tabs.${tab}`)}</Button>
        ))}
        <Button icon="menu" variant="ghost" className={`vesper-mobile-nav-tab${moreActive ? ' is-active' : ''}`}
          aria-label={t('chat.select.more')} aria-haspopup="dialog" aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}>{t('chat.select.more')}</Button>
      </nav>
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" label={t('nav.menu.tabs')} closeLabel={t('common.close')} className="vesper-mobile-more-panel">
          <SheetHeader><SheetTitle>{t('nav.menu.tabs')}</SheetTitle></SheetHeader>
          <Stack gap={1} overflow="scroll-y" className="vesper-mobile-more-list">
            {moreTabs.map(tab => (
              <Button key={tab} icon={tabIcon(tab)} variant={active === tab ? 'secondary' : 'ghost'}
                className="vesper-mobile-more-item" aria-current={active === tab ? 'page' : undefined}
                onClick={() => select(tab)}>{t(`tabs.${tab}`)}</Button>
            ))}
          </Stack>
        </SheetContent>
      </Sheet>
    </>
  );
}
