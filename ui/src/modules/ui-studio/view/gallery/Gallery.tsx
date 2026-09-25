// The UI Studio's gallery (was dev/preview.html): one group of demos at a
// time — a nav with a filter, one section per demo, each demo guarded so a
// broken one shows its error in its own section. Day / night and the skin
// apply to this area only (`data-theme-mode` / `data-skin` scope), never to
// the rest of the app.
import { Component, h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Sidebar, SidebarContent, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from '/ui/components/basics/sidebar/Sidebar.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyH2, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Card } from '/ui/components/basics/card/Card.tsx';
import { SKINS } from '/ui/components/complex/skins/skins.ts';
import { t } from '../../../../i18n';
import { entries } from '../../scripts/gallery';
import { Blueprints, blueprintNav } from './Blueprints';

/** One broken demo shows its error in its own section, not a blank tab. */
class Guard extends Component<{ path: string }, { error: any }> {
  state = { error: null };
  componentDidCatch(error: any) { this.setState({ error }); }
  render() {
    const { error } = this.state as { error: any };
    if (!error) return this.props.children;
    return h('pre', { class: 'vesper-gallery-error' }, `${this.props.path}\n${error?.stack ?? error}`);
  }
}

const TIMELINE_S = 60;
const sceneAnimations = (root: HTMLElement | null) => document.getAnimations()
  .filter(a => a instanceof CSSAnimation && root?.contains((a.effect as KeyframeEffect)?.target as Node));

/** Play / pause and scrub every CSS animation in the demos. */
function Timeline({ root }: { root: { current: HTMLElement | null } }) {
  const [playing, setPlaying] = useState(true);
  const [time, setTime] = useState(0);
  useEffect(() => {
    sceneAnimations(root.current).forEach(a => (playing ? a.play() : a.pause()));
    if (!playing) return;
    const tick = setInterval(() => {
      const now = Number(sceneAnimations(root.current)[0]?.currentTime ?? 0) / 1000;
      setTime(Math.round((now % TIMELINE_S) * 10) / 10);
    }, 250);
    return () => clearInterval(tick);
  }, [playing]);
  const seek = ([s]: number[]) => {
    setPlaying(false);
    setTime(s);
    sceneAnimations(root.current).forEach(a => { a.pause(); a.currentTime = s * 1000; });
  };
  return (
    <Row gap={3} grow className="vesper-gallery-timeline">
      <Toggle pressed={playing} onPressedChange={setPlaying} variant="outline" size="sm" aria-label={t(playing ? 'studio.g.pause' : 'studio.g.play')}>
        <Icon name={playing ? 'pause' : 'play'} size={14} />
      </Toggle>
      <Slider className="vesper-gallery-timeline-slider" value={[time]} onValueChange={seek} min={0} max={TIMELINE_S} step={0.1} label={t('studio.g.time')} format={(v: number) => `${v.toFixed(1)} s`} />
    </Row>
  );
}

/** The demos of the open group: a filter, one entry per demo, the one on
 *  screen marked while scrolling. Enter jumps to the first match. */
function Nav({ list, scroller }: { list: { name: string; id: string }[]; scroller: { current: HTMLElement | null } }) {
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState('');
  const { collapsed } = useSidebar();
  useEffect(() => {
    const visible = new Set<string>();
    const seen = new IntersectionObserver(items => {
      items.forEach(i => (i.isIntersecting ? visible.add(i.target.id) : visible.delete(i.target.id)));
      const first = list.find(({ id }) => visible.has(id));
      if (first) setCurrent(first.id);
    }, { root: scroller.current, rootMargin: '-60px 0px -60% 0px' });
    list.forEach(({ id }) => { const el = document.getElementById(id); if (el) seen.observe(el); });
    return () => seen.disconnect();
  }, [list.map(i => i.id).join()]);
  const q = query.trim().toLowerCase();
  const matches = list.filter(i => i.name.toLowerCase().includes(q));
  const go = (id: string) => { document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); setCurrent(id); };
  return (
    <Sidebar className="vesper-gallery-nav">
      <SidebarHeader>
        {!collapsed && <Input value={query} placeholder={t('studio.g.find')} aria-label={t('studio.g.find')}
          onInput={(e: any) => setQuery(e.currentTarget.value)}
          onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' && matches[0]) go(matches[0].id); }} />}
        <SidebarTrigger />
      </SidebarHeader>
      <SidebarContent>
        <SidebarMenu>
          {matches.map(({ name, id }) => (
            <SidebarMenuItem key={id}><SidebarMenuButton active={current === id} onClick={() => go(id)}>{name}</SidebarMenuButton></SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarContent>
    </Sidebar>
  );
}

export function Gallery({ group }: { group: string }) {
  const [day, setDay] = useState(false);
  const [skin, setSkin] = useState('default');
  const scroller = useRef<HTMLElement>(null);
  const shown = entries.filter(e => e.group === group);
  const nav = group === 'blueprints' ? blueprintNav : shown.map(({ name }) => ({ name, id: `${group}-${name}` }));
  return (
    <SidebarProvider storageKey="vesper.studio.gallery-nav" className="vesper-gallery">
      <Nav list={nav} scroller={scroller} />
      <Stack scroll grow gap={0} elRef={scroller} className="vesper-gallery-main"
        data-theme-mode={day ? 'light' : 'dark'} data-skin={skin === 'default' ? undefined : skin}>
        <Row gap={3} justify="between" wrap className="vesper-gallery-bar">
          <TypographyMuted>{t('studio.g.count', { n: group === 'blueprints' ? nav.length : shown.length })}</TypographyMuted>
          {(group === 'backgrounds' || group === 'ornaments') && <Timeline root={scroller} />}
          <ToggleGroup value={skin} onValueChange={(s: string | null) => s && setSkin(s)}>
            {SKINS.map(({ id, label }) => <ToggleGroupItem key={id} value={id} title={t('studio.g.skin', { name: label })}>{label}</ToggleGroupItem>)}
          </ToggleGroup>
          <Toggle pressed={day} onPressedChange={setDay} variant="outline" size="sm">{day ? `☀️ ${t('studio.g.day')}` : `🌙 ${t('studio.g.night')}`}</Toggle>
        </Row>
        {group === 'blueprints'
          ? <Blueprints />
          : !shown.length
            ? <TypographyMuted>{t('studio.g.none', { group })}</TypographyMuted>
            : shown.map(({ path, name, Demo }) => (
              <Stack as="section" key={path} className="vesper-gallery-section" id={`${group}-${name}`}>
                <TypographyH2>{name}</TypographyH2>
                <Card className="vesper-gallery-demo"><Guard path={path}><Demo /></Guard></Card>
              </Stack>
            ))}
      </Stack>
    </SidebarProvider>
  );
}
