import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import '../scene.css';
import './starfield.css';

// Stars rising and twinkling on a canvas, and every few seconds a burst of
// sparks in the accent. The colors come from CSS (the scene tokens by mode):
// the canvas's own `color` is the star ink, `border-color` the accent, and
// its background the ground. A theme change is picked up within a second;
// a mode change restarts the field.
const BURST_MS = 2500;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function Starfield({ mode = 'dark' }: { mode?: 'dark' | 'light' }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0, height = 0, frame = 0, raf = 0, ink = '', accent = '';
    let nextBurst = performance.now() + BURST_MS;

    const readColors = () => {
      const style = getComputedStyle(canvas);
      ink = style.color;
      accent = style.borderTopColor;
    };
    const resize = () => {
      const dpr = devicePixelRatio || 1;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    readColors();

    const star = () => ({
      x: Math.random() * width, y: Math.random() * height, r: rand(.4, 1.6),
      speed: rand(.03, .18), drift: rand(-.04, .04), opacity: rand(.2, .9),
      twinkle: rand(.005, .02), phase: Math.random() * Math.PI * 2,
    });
    const stars = Array.from({ length: (navigator.hardwareConcurrency ?? 8) <= 4 ? 32 : 75 }, star);
    const sparks: { x: number; y: number; vx: number; vy: number; r: number; life: number; decay: number }[] = [];
    const burst = () => {
      const x = Math.random() * width, y = Math.random() * height;
      for (let i = rand(6, 18) | 0; i > 0; i--) {
        const angle = Math.random() * Math.PI * 2, speed = rand(.3, 1.8);
        sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: rand(.5, 2), life: 1, decay: rand(.004, .012) });
      }
    };

    const draw = (now: number) => {
      if (++frame % 60 === 0) readColors();
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = ink;
      for (const s of stars) {
        ctx.globalAlpha = s.opacity * (.5 + .5 * Math.sin(s.phase));
        ctx.fillRect(s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
        if (still) continue;
        s.phase += s.twinkle;
        s.y -= s.speed;
        s.x += s.drift;
        if (s.y < -4) { s.y = height + 4; s.x = Math.random() * width; }
        if (s.x < -4) s.x = width + 4;
        if (s.x > width + 4) s.x = -4;
      }
      if (!still && now >= nextBurst) { burst(); nextBurst = now + BURST_MS; }
      ctx.fillStyle = accent;
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.x += p.vx; p.y += p.vy; p.vx *= .97; p.vy *= .97; p.life -= p.decay;
        if (p.life <= 0) { sparks.splice(i, 1); continue; }
        ctx.globalAlpha = p.life * .8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    const onResize = () => { resize(); readColors(); if (still) draw(0); };
    addEventListener('resize', onResize);
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', onResize); };
  }, [mode]);

  return <canvas ref={ref} class={`vesper-scene starfield is-${mode}`} aria-hidden="true" />;
}
