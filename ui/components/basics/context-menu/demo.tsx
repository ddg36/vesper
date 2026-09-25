import { DropdownMenuItem as ContextMenuItem, DropdownMenuSeparator as ContextMenuSeparator, DropdownMenuLabel as ContextMenuLabel, DropdownMenuShortcut as ContextMenuShortcut } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from './ContextMenu.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <ContextMenu>
      <ContextMenuTrigger>
        <Row gap={0} justify="center" className="vesper-context-menu-demo-area">Right-click here</Row>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuLabel>Actions</ContextMenuLabel>
        <ContextMenuSeparator />
        <ContextMenuItem icon="check" onClick={() => {}}>
          Copy
          <ContextMenuShortcut>⌘C</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem icon="bookmark" onClick={() => {}}>Save</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem danger icon="close" onClick={() => {}}>Delete</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>;
}
