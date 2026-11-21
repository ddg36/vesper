import { h } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import '../scene.css';
import './starfield.css';

// The Vesper dusk is built as an existing Background scene, not a custom
// widget in Chat/Music. CSS owns the orbital light, Canvas draws sparse dust
// and fleeting comets. Both follow the user-selected theme accent.
const BURST_MS = 7800;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function Starfield({ mode = 'dark' }: { mode?: 'dark' | 'light' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scene = sceneRef.current!;
    let width = 0, height = 0, frame = 0, raf = 0, lastFrame = 0, ink = '', accent = '';
    let pointerRaf = 0;
    let pointerX = .8, pointerY = .7;
    let nextBurst = performance.now() + BURST_MS;

    const readColors = () => {
      const style = getComputedStyle(canvas);
      ink = style.color;
      accent = style.borderTopColor;
    };
    const resize = () => {
      // Decorative particles need no 4K-resolution buffer on HiDPI screens.
      const dpr = Math.min(devicePixelRatio || 1, 1.5);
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
    const stars = Array.from({ length: (navigator.hardwareConcurrency ?? 8) <= 4 ? 22 : 48 }, star);
    const sparks: { x: number; y: number; vx: number; vy: number; r: number; life: number; decay: number }[] = [];
    const burst = () => {
      const x = Math.random() * width, y = Math.random() * height;
      for (let i = rand(6, 18) | 0; i > 0; i--) {
        const angle = Math.random() * Math.PI * 2, speed = rand(.3, 1.8);
        sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: rand(.3, 1.1), life: 1, decay: rand(.007, .016) });
      }
    };

    const draw = (now: number, force = false) => {
      // The slow atmospheric motion is ample at 30 fps; avoid a continuous
      // full-speed Canvas loop while an IDE-like workspace is being used.
      // A forced single repaint keeps screenshots of background tabs current.
      if (!force && !still && now - lastFrame < 32) { raf = requestAnimationFrame(draw); return; }
      lastFrame = now;
      if (++frame % 30 === 0) readColors();
      ctx.clearRect(0, 0, width, height);

      // Three softly moving strands cross the dusk. Unlike a generic glow,
      // these leave a recognisable, theme-colored signature on the scene.
      // Their opacity is intentionally low under labels and editors.
      const wave = still ? 0 : now * .00022;
      const filament = ctx.createLinearGradient(0, height, width, 0);
      filament.addColorStop(0, 'transparent');
      filament.addColorStop(.26, ink);
      filament.addColorStop(.72, accent);
      filament.addColorStop(1, 'transparent');
      ctx.save();
      ctx.strokeStyle = filament;
      ctx.shadowColor = accent;
      for (let i = 0; i < 3; i++) {
        const shift = Math.sin(wave + i * .95) * height * .042;
        ctx.beginPath();
        ctx.moveTo(-width * .07, height * (.97 - i * .018));
        ctx.bezierCurveTo(
          width * .31, height * (.88 - i * .032) + shift,
          width * .74, height * (.78 - i * .036) - shift,
          width * 1.13, height * (.43 - i * .023),
        );
        ctx.lineWidth = i === 0 ? 1.15 : .6;
        ctx.globalAlpha = (i === 0 ? .38 : .18) * (mode === 'light' ? .5 : 1);
        ctx.shadowBlur = i === 0 ? 15 : 5;
        ctx.stroke();
      }
      ctx.restore();

      ctx.fillStyle = ink;
      for (const s of stars) {
        ctx.globalAlpha = s.opacity * (.22 + .4 * Math.sin(s.phase) ** 2);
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
      if (!still && !force) raf = requestAnimationFrame(draw);
    };
    draw(0);

    const onResize = () => { resize(); readColors(); if (still || document.hidden) draw(performance.now(), true); };
    const observer = new ResizeObserver(onResize);
    observer.observe(scene);
    // Chromium may throttle requestAnimationFrame even for a secondary window.
    // On an accent change force one frame rather than leaving the old color
    // in the particle canvas while the CSS ambient layers have already updated.
    const colorObserver = new MutationObserver(() => {
      readColors();
      draw(performance.now(), true);
    });
    colorObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    const onPointer = (e: PointerEvent) => {
      if (still) return;
      pointerX = e.clientX / Math.max(1, innerWidth);
      pointerY = e.clientY / Math.max(1, innerHeight);
      if (pointerRaf) return;
      pointerRaf = requestAnimationFrame(() => {
        pointerRaf = 0;
        scene.style.setProperty('--vesper-glint-x', `${(pointerX * 100).toFixed(1)}%`);
        scene.style.setProperty('--vesper-glint-y', `${(pointerY * 100).toFixed(1)}%`);
      });
    };
    addEventListener('pointermove', onPointer, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(pointerRaf);
      observer.disconnect();
      colorObserver.disconnect();
      removeEventListener('pointermove', onPointer);
    };
  }, [mode]);

  return <div ref={sceneRef} class={`vesper-scene starfield is-${mode}`} aria-hidden="true">
    <div class="starfield-veil" />
    <div class="starfield-orbit" />
    <div class="starfield-orbit is-inner" />
    <div class="starfield-horizon" />
    <div class="starfield-glint" />
    <canvas ref={ref} class="starfield-particles" />
  </div>;
}
