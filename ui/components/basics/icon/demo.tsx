import { useState } from 'preact/hooks';
import { Icon, ICON_NAMES } from './Icon.tsx';
import './icon-demo.css';
import { Grid } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [copied, setCopied] = useState('');
  return (
    <div class="vesper-icon-demo">
      <p class="vesper-icon-demo-note">{ICON_NAMES.length} icons · click one to copy its name</p>
      <Grid min="96px" gap={1}>
        {ICON_NAMES.map(name => (
          <button key={name} type="button" class="vesper-icon-demo-cell" title={name}
            onClick={() => navigator.clipboard?.writeText(name).then(() => setCopied(name))}>
            <Icon name={name} size={20} />
            <span>{copied === name ? 'copied' : name}</span>
          </button>
        ))}
      </Grid>
    </div>
  );
}
