import { NavigationMenu, NavigationMenuItem, NavigationMenuTrigger, NavigationMenuContent, NavigationMenuLink } from './NavigationMenu.tsx';

const LINKS = [
  { title: 'Introduction', description: 'How to get started with vesper.' },
  { title: 'Installation', description: 'Requirements and first run.' },
  { title: 'Components', description: 'The UI library, in order.' },
  { title: 'Extensions', description: 'Add your own labs.' },
];

export function Demo() {
  return <NavigationMenu>
      <NavigationMenuItem>
        <NavigationMenuTrigger>Documentation</NavigationMenuTrigger>
        <NavigationMenuContent>
          <div class="vesper-navigation-menu-grid">
            {LINKS.map(l => <NavigationMenuLink key={l.title} title={l.title} description={l.description} onClick={() => {}} />)}
          </div>
        </NavigationMenuContent>
      </NavigationMenuItem>
      <NavigationMenuItem>
        <NavigationMenuTrigger>Components</NavigationMenuTrigger>
        <NavigationMenuContent>
          <div class="vesper-navigation-menu-grid vesper-navigation-menu-grid-narrow">
            <NavigationMenuLink title="Accordion" onClick={() => {}} />
            <NavigationMenuLink title="Button" onClick={() => {}} />
            <NavigationMenuLink title="Dialog" onClick={() => {}} />
          </div>
        </NavigationMenuContent>
      </NavigationMenuItem>
    </NavigationMenu>
  ;
}
