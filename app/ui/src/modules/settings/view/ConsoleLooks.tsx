// How the chat draws each family of tool calls (a terminal each): the
// person's pick per family, kept in this browser like the chat's other looks,
// and the last one changed shown as the chat would draw it.
import { useState } from 'preact/hooks';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../i18n';
import { FAMILIES, saveLook, savedLooks, toolConsole, VARIANTS, type Family } from '../../ai-chat/scripts/chat/toolConsole';
import { ToolTerminal } from '../../ai-chat/view/chat/ToolCallView';
import type { ConsoleVariant } from '/ui/components/basics/console/Console.tsx';

const shell = (command: string, output: string) => ({ name: 'bash', args: { command }, status: 'done', output });
const SAMPLES: Record<Family, { name: string; args: any; status: string; output: string; details?: any }> = {
  bash: shell('ls -la', 'total 8\ndrwxr-xr-x 2 me me 4096 .\n-rw-r--r-- 1 me me  120 notes.md'),
  git: shell('git status --short', ' M ui/src/App.tsx\n?? ui/components/basics/console/'),
  docker: shell('docker compose ps', 'NAME      STATUS\nvesper    Up 2 hours'),
  remote: shell('ssh pi@box uptime', ' 10:42:01 up 12 days,  load average: 0.08'),
  build: shell('cargo build', '   Compiling vesper v0.3.0\n    Finished dev in 4.21s'),
  read: { name: 'read', args: { path: 'ui/hello.ts' }, status: 'done', output: 'export const hello = (name: string) => `hi ${name}`;' },
  edit: { name: 'edit', args: { path: 'ui/hello.ts' }, status: 'done', output: '', details: { diff: '  1 - export const hello = () => "hi";\n  1 + export const hello = (name: string) => `hi ${name}`;' } },
  write: { name: 'write', args: { path: 'ui/hello.ts', content: 'export const hello = (name: string) => `hi ${name}`;' }, status: 'done', output: '' },
  search: { name: 'grep', args: { pattern: 'hello', path: 'ui' }, status: 'done', output: 'ui/hello.ts:1:export const hello' },
};

export function ConsoleLooks() {
  const [looks, setLooks] = useState(savedLooks);
  const [shown, setShown] = useState<Family>('bash');
  const pick = (family: Family, variant: string) => {
    saveLook(family, (variant || null) as ConsoleVariant | null);
    setLooks(savedLooks());
    setShown(family);
  };
  const preview = toolConsole(SAMPLES[shown], looks)!;
  return (
    <Stack gap={3}>
      <div class="vesper-settings-consoles">
        {(Object.keys(FAMILIES) as Family[]).map(family => (
          <Stack as="label" gap={1} key={family}>
            <span>{t(`consoles.${family}`)}</span>
            <NativeSelect value={looks[family] ?? ''} onChange={(e: any) => pick(family, e.currentTarget.value)} onFocus={() => setShown(family)}>
              <option value="">{t('consoles.default', { name: FAMILIES[family] })}</option>
              {VARIANTS.map(v => <option key={v} value={v}>{v}</option>)}
            </NativeSelect>
          </Stack>
        ))}
      </div>
      <ToolTerminal terminal={preview} shell={false} />
    </Stack>
  );
}
