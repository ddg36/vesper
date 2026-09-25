import { useState } from 'preact/hooks';
import { DropdownMenuItem as MenubarItem, DropdownMenuCheckboxItem as MenubarCheckboxItem, DropdownMenuSeparator as MenubarSeparator, DropdownMenuShortcut as MenubarShortcut } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Menubar, MenubarMenu, MenubarTrigger, MenubarContent } from './Menubar.tsx';

export function Demo() {
  const [autoSave, setAutoSave] = useState(true);

  return <Menubar>
      <MenubarMenu>
        <MenubarTrigger>File</MenubarTrigger>
        <MenubarContent>
          <MenubarItem onClick={() => {}}>
            New
            <MenubarShortcut>⌘N</MenubarShortcut>
          </MenubarItem>
          <MenubarItem onClick={() => {}}>Open...</MenubarItem>
          <MenubarSeparator />
          <MenubarCheckboxItem checked={autoSave} onCheckedChange={setAutoSave}>Autosave</MenubarCheckboxItem>
        </MenubarContent>
      </MenubarMenu>
      <MenubarMenu>
        <MenubarTrigger>Edit</MenubarTrigger>
        <MenubarContent>
          <MenubarItem onClick={() => {}}>
            Undo
            <MenubarShortcut>⌘Z</MenubarShortcut>
          </MenubarItem>
          <MenubarItem onClick={() => {}}>Redo</MenubarItem>
        </MenubarContent>
      </MenubarMenu>
      <MenubarMenu>
        <MenubarTrigger>View</MenubarTrigger>
        <MenubarContent>
          <MenubarItem onClick={() => {}}>Full screen</MenubarItem>
        </MenubarContent>
      </MenubarMenu>
    </Menubar>;
}
