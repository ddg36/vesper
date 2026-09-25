import { h } from 'preact';
import { useState } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import './scene-frame.css';

// A scene's demo: one resizable frame (drag its corner to try tall or wide
// windows) with its own day/night toggle, starting from the page's mode.
export function SceneFrame({ scene: Scene }: { scene: (props: { mode: 'dark' | 'light' }) => any }) {
  const [day, setDay] = useState(() => document.documentElement.dataset.themeMode === 'light');
  return (
    <div class="vesper-scene-frame">
      <Scene mode={day ? 'light' : 'dark'} />
      <Toggle pressed={day} onPressedChange={setDay} variant="outline" size="sm" className="vesper-scene-frame-mode" aria-label={day ? 'Night' : 'Day'}>
        <Icon name={day ? 'sun' : 'moon'} size={14} />
      </Toggle>
    </div>
  );
}
