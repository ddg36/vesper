import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Toggle } from './Toggle.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={4}>
      <Row>
        <Toggle defaultPressed>
          <Icon name="bookmark" size={15}  />
        </Toggle>
        <Toggle>
          <Icon name="check" size={15}  />
          Bookmark
        </Toggle>
      </Row>
      <Row>
        <Toggle variant="outline">Outline</Toggle>
        <Toggle size="sm">Small</Toggle>
        <Toggle size="lg">Large</Toggle>
        <Toggle disabled>Disabled</Toggle>
      </Row>
    </Stack>;
}
