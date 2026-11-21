import { AspectRatio } from './AspectRatio.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { SimpleImage } from '../image/Image.tsx';
import '../image/image.css';

const IMG = 'https://images.unsplash.com/photo-1516117172878-fd2c41f4a759?w=800&dpr=2&q=80';

export function Demo() {
 return <Row gap={5} align="start" wrap className="vesper-aspect-ratio-demo-grid">
 <div>
 <p class="vesper-aspect-ratio-demo-label">16:9 — ratio={16 / 9}</p>
 <AspectRatio ratio={16 / 9} className="vesper-aspect-ratio-demo">
 <SimpleImage src={IMG} alt="Paisaje 16:9" radius="none" expandable={true} style="width:100%;height:100%" />
 </AspectRatio>
 </div>
 <div>
 <p class="vesper-aspect-ratio-demo-label">Square — ratio={1 / 1}</p>
 <AspectRatio ratio={1 / 1} className="vesper-aspect-ratio-demo">
 <SimpleImage src={IMG} alt="Square landscape" radius="none" expandable={true} style="width:100%;height:100%" />
 </AspectRatio>
 </div>
 <div>
 <p class="vesper-aspect-ratio-demo-label">Portrait — ratio={9 / 16}</p>
 <AspectRatio ratio={9 / 16} className="vesper-aspect-ratio-demo">
 <SimpleImage src={IMG} alt="Portrait landscape" radius="none" expandable={true} style="width:100%;height:100%" />
 </AspectRatio>
 </div>
 </Row>;
}
