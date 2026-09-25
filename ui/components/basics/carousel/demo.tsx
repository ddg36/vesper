import { useState, useEffect } from 'preact/hooks';
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } from './Carousel.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

function Slide({ n }) {
  return <Row gap={0} justify="center" className="vesper-carousel-demo-slide">
      <span>{n}</span>
    </Row>;
}

export function Demo() {
  const [api, setApi] = useState(null);
  const [current, setCurrent] = useState(0);
  const [count, setCount] = useState(0);
  const [autoplay, setAutoplay] = useState(false);

  useEffect(() => {
    if (!api) return undefined;
    setCount(api.scrollSnapList().length);
    setCurrent(api.selectedScrollSnap() + 1);
    const onSelect = () => setCurrent(api.selectedScrollSnap() + 1);
    api.on('select', onSelect);
    return () => api.off('select', onSelect);
  }, [api]);

  // "Plugin" for autoplay, home-made -- same result as
  // embla-carousel-autoplay but without the library (no bundler here).
  useEffect(() => {
    if (!api || !autoplay) return undefined;
    const id = setInterval(() => api.scrollNext(), 2000);
    return () => clearInterval(id);
  }, [api, autoplay]);

  return <Stack gap={6}>
      <div>
        <p class="vesper-carousel-demo-label">Basic</p>
        <Carousel className="vesper-carousel-demo-basic" opts={{ loop: true }} setApi={setApi}>
          <CarouselContent>
            {Array.from({ length: 5 }, (_, i) => <CarouselItem key={i}><Slide n={i + 1}  /></CarouselItem>)}
          </CarouselContent>
          <CarouselPrevious />
          <CarouselNext />
        </Carousel>
        <p class="vesper-carousel-demo-caption">Slide {current} of {count}</p>
      </div>

      <div>
        <p class="vesper-carousel-demo-label">Sizes (basis-1/3)</p>
        <Carousel className="vesper-carousel-demo-basic">
          <CarouselContent>
            {Array.from({ length: 6 }, (_, i) => <CarouselItem key={i} className="vesper-carousel-basis-third"><Slide n={i + 1}  /></CarouselItem>)}
          </CarouselContent>
          <CarouselPrevious />
          <CarouselNext />
        </Carousel>
      </div>

      <div>
        <p class="vesper-carousel-demo-label">Spacing + centered</p>
        <Carousel className="vesper-carousel-demo-basic" opts={{ align: 'center' }}>
          <CarouselContent className="vesper-carousel-gap">
            {Array.from({ length: 6 }, (_, i) => <CarouselItem key={i} className="vesper-carousel-basis-half vesper-carousel-gap-item"><Slide n={i + 1}  /></CarouselItem>)}
          </CarouselContent>
          <CarouselPrevious />
          <CarouselNext />
        </Carousel>
      </div>

      <div>
        <p class="vesper-carousel-demo-label">Vertical</p>
        <Carousel orientation="vertical" className="vesper-carousel-demo-vertical">
          <CarouselContent>
            {Array.from({ length: 4 }, (_, i) => <CarouselItem key={i}><Slide n={i + 1}  /></CarouselItem>)}
          </CarouselContent>
          <CarouselPrevious />
          <CarouselNext />
        </Carousel>
      </div>

      <Row>
        <input type="checkbox" id="vesper-carousel-demo-autoplay" checked={autoplay} onChange={e => setAutoplay(e.currentTarget.checked)} />
        <label for="vesper-carousel-demo-autoplay" style="font-size:12.5px;color:var(--vesper-text-dim);">Autoplay on the basic carousel above (every 2 s, loop)</label>
      </Row>
    </Stack>
  ;
}
