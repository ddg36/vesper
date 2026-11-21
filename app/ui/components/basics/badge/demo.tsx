import { useState } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Badge } from './Badge.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [chips, setChips] = useState(['photo.png', 'notes.md']);
  return <Stack gap={4}>
      <Row wrap>
        {chips.map(c => <Badge key={c} variant="outline" onRemove={() => setChips(list => list.filter(x => x !== c))}>{c}</Badge>)}
      </Row>
      <Row wrap>
        <Badge>Default</Badge>
        <Badge variant="secondary">Secondary</Badge>
        <Badge variant="destructive">Destructive</Badge>
        <Badge variant="outline">Outline</Badge>
      </Row>
      <Row wrap>
        <Badge variant="secondary">
          <Icon name="check" size={12}  />
          Verified
        </Badge>
        <Badge variant="outline">
          Bookmark
          <Icon name="bookmark" size={12}  />
        </Badge>
      </Row>
      <Row wrap>
        <Badge className="vesper-badge-blue">Blue</Badge>
        <Badge className="vesper-badge-green">Green</Badge>
        <Badge className="vesper-badge-sky">Sky</Badge>
        <Badge className="vesper-badge-purple">Purple</Badge>
        <Badge className="vesper-badge-red">Red</Badge>
      </Row>
    </Stack>;
}
