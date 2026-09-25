import { useState } from 'preact/hooks';
import { InputOTP } from './InputOTP.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [code, setCode] = useState('');
  return <Stack gap={3}>
      <InputOTP length={6} value={code} onChange={setCode}  />
      <p style="margin:0;font-size:12px;color:var(--vesper-text-dim);">Code: <strong style="color:var(--vesper-accent);font-family:ui-monospace,monospace;">{code || '––––––'}</strong></p>
    </Stack>;
}
