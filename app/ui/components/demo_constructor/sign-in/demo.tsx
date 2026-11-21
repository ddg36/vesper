import { Rendered, type LayoutDoc } from '../Rendered.tsx';
import layout from './layout.json';

export function Demo() {
  return <Rendered doc={layout as LayoutDoc} />;
}
