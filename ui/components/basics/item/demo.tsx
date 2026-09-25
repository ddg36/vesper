import { Button } from '/ui/components/basics/button/Button.tsx';
import { Avatar, AvatarFallback } from '/ui/components/basics/avatar/Avatar.tsx';
import { Item, ItemMedia, ItemContent, ItemTitle, ItemDescription, ItemActions, ItemGroup } from './Item.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack style="max-width:340px;">
      <Item variant="outline">
        <ItemMedia icon="bookmark"  />
        <ItemContent>
          <ItemTitle>vesper update</ItemTitle>
          <ItemDescription>New components in the gallery.</ItemDescription>
        </ItemContent>
        <ItemActions>
          <Button variant="ghost" size="sm">View</Button>
        </ItemActions>
      </Item>
      <ItemGroup label="Folders" className="vesper-item-demo-group">
        {['aurora', 'music', 'vesper', 'notes', 'photos'].map(name => (
          <Item key={name} onClick={() => {}}><ItemMedia icon="folder" /><ItemContent><ItemTitle>{name}</ItemTitle></ItemContent></Item>
        ))}
      </ItemGroup>
      <Item variant="outline">
        <Avatar><AvatarFallback>DM</AvatarFallback></Avatar>
        <ItemContent>
          <ItemTitle>Vesper</ItemTitle>
          <ItemDescription>Last seen 2 minutes ago.</ItemDescription>
        </ItemContent>
      </Item>
    </Stack>;
}
