import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DropdownMenu, DropdownMenuRadioItem, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent } from './DropdownMenu.tsx';

export function Demo() {
  const [showBar, setShowBar] = useState(true);
  const [showPanel, setShowPanel] = useState(false);
  const [side, setSide] = useState('right');

  return <DropdownMenu>
      <DropdownMenuTrigger>
        <Button variant="outline">Open menu</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>My account</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon="check" onClick={() => {}}>
          Profile
          <DropdownMenuShortcut>⌘P</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem icon="bookmark" onClick={() => {}}>Saved</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger icon="folder">Projects</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem icon="folder" onClick={() => {}}>vesper</DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger icon="folder">Labs</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem onClick={() => {}}>component-preview</DropdownMenuItem>
                <DropdownMenuItem onClick={() => {}}>style-builder</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem icon="folder" onClick={() => {}}>Archived</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={showBar} onCheckedChange={setShowBar}>Show bar</DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={showPanel} onCheckedChange={setShowPanel}>Show panel</DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Rail side</DropdownMenuLabel>
        <DropdownMenuRadioItem checked={side === 'right'} onClick={() => setSide('right')}>Right</DropdownMenuRadioItem>
        <DropdownMenuRadioItem checked={side === 'left'} onClick={() => setSide('left')}>Left</DropdownMenuRadioItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem danger icon="close" onClick={() => {}}>Delete account</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>;
}
