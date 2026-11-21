import { useState } from 'preact/hooks';
import { DropZone, Sortable, SortableItem, SortableHandle } from './DragDrop.tsx';
import { moved } from './reorder.ts';
import { Stack, Row, Grid } from '/ui/components/basics/layout/Layout.tsx';
import { Item, ItemContent, ItemTitle, ItemDescription } from '/ui/components/basics/item/Item.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';

export function Demo() {
  const [files, setFiles] = useState<string[]>([]);
  const [members, setMembers] = useState(['Seraphina', 'Aqua', 'Megumin', 'Darkness']);
  const [tiles, setTiles] = useState(['A', 'B', 'C', 'D', 'E', 'F']);
  return <Stack gap={5}>
      <DropZone accept="image/png,.json" onFiles={f => setFiles(f.map(x => x.name))} onReject={f => setFiles(f.map(x => `${x.name} (not taken)`))}
        label="Drop character cards here" hint="PNG or JSON" browseLabel="Choose files" />
      {files.length > 0 && <Row gap={1} wrap>{files.map(f => <Badge key={f} variant="secondary">{f}</Badge>)}</Row>}
      <DropZone variant="overlay" accept="image/*" onFiles={f => setFiles(f.map(x => x.name))} label="Drop images on the list">
        <Stack gap={1}>
          <TypographyMuted>Drag by the grip, or focus it and use the arrow keys.</TypographyMuted>
          <Sortable label="Group members" onMove={(from, to) => setMembers(list => moved(list, from, to))}>
            {members.map((name, i) => (
              <SortableItem key={name} index={i}>
                <Item variant="outline">
                  <SortableHandle index={i} />
                  <ItemContent><ItemTitle>{name}</ItemTitle><ItemDescription>Speaks #{i + 1}</ItemDescription></ItemContent>
                </Item>
              </SortableItem>
            ))}
          </Sortable>
        </Stack>
      </DropZone>
      <Stack gap={1}>
        <TypographyMuted>A grid: the whole tile drags.</TypographyMuted>
        <Grid min="72px" gap={2}>
          <Sortable label="Gallery" onMove={(from, to) => setTiles(list => moved(list, from, to))}>
            {tiles.map((tile, i) => (
              <SortableItem key={tile} index={i} grab>
                <Item variant="outline"><ItemContent><ItemTitle>{tile}</ItemTitle></ItemContent></Item>
              </SortableItem>
            ))}
          </Sortable>
        </Grid>
      </Stack>
    </Stack>;
}
