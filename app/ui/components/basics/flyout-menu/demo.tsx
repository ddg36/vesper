import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { FlyoutMenu } from './FlyoutMenu.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const DEMO_ITEMS = [
  {
    type: 'folder', name: 'Castlevania', children: [
      { type: 'file', name: 'Simons Theme.mp3', meta: '3.1 MB' },
      { type: 'file', name: 'Bloodlines.mp3', meta: '2.8 MB' },
      {
        type: 'folder', name: 'Symphony of the Night', children: [
          { type: 'file', name: 'Dracula.mp3', meta: '4.0 MB' },
          { type: 'file', name: 'Requiem.mp3', meta: '3.6 MB' },
        ],
      },
    ],
  },
  {
    type: 'folder', name: 'Chrono Trigger', children: [
      { type: 'file', name: 'Corridors of Time.mp3', meta: '3.9 MB' },
    ],
  },
  { type: 'file', name: 'armor animaria.wav', meta: '812 KB' },
  { type: 'file', name: 'BLODDY TEARSS.mp3', meta: '2.2 MB' },
  // Cadena 1-1-1-1: 4 carpetas anidadas de a una, para estresar el flip
  // recursivo a varios niveles de profundidad.
  {
    type: 'folder', name: 'Level 1', children: [
      {
        type: 'folder', name: 'Level 2', children: [
          {
            type: 'folder', name: 'Level 3', children: [
              {
                type: 'folder', name: 'Level 4', children: [
                  { type: 'file', name: 'deep.mp3', meta: '1.4 MB' },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

export function Demo() {
  const [selected, setSelected] = useState('');

  return <Stack gap={3}>
      <FlyoutMenu items={DEMO_ITEMS} onSelectFile={file => setSelected(file.name)}>
        <Button variant="outline">📂 Library</Button>
      </FlyoutMenu>
      {selected && <div style="font-size:12.5px;color:var(--vesper-text-dim);">Selected: <strong style="color:var(--vesper-accent);">{selected}</strong></div>}
    </Stack>
  ;
}
