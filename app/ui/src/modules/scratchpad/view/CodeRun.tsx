// Under a code block: its language, Run, and the last run's output (a
// terminal: stdout, stderr, the exit code and the time).
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Console } from '/ui/components/basics/console/Console.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { errorText, t } from '../../../i18n';
import type { Run } from '../scripts/notes';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function CodeRun({ lang, run, onLang, onRun }: { lang: string; run?: Run | 'running'; onLang: (lang: string) => void; onRun: () => void }) {
  const running = run === 'running';
  const done = run && run !== 'running' ? run : null;
  // The run's own end ("exit 1") is the terminal's; any other failure (no runtime, a timeout) is said beside Run.
  const exit = done && (done.ok ? 0 : /^exit (-?\d+)$/.exec(done.error ?? '')?.[1]);
  const failure = done && exit == null ? errorText(done.error ?? '') : null;
  return (
    <Stack gap={1}>
      <Row>
        <Stack w={130}>
          <Input size="sm" value={lang} placeholder={t('scratchpad.code_lang')} aria-label={t('scratchpad.code_lang')}
            onInput={(e: any) => onLang(e.currentTarget.value)} />
        </Stack>
        <Button size="sm" variant="ghost" icon="play" disabled={running || !lang.trim()} onClick={onRun}>{t('scratchpad.run')}</Button>
        {failure && <Badge variant="destructive">{failure}</Badge>}
      </Row>
      {(running || (done && exit != null)) && (
        <Console output={done?.stdout} stderr={done?.stderr} running={running} exitCode={exit == null ? undefined : Number(exit)} duration={done?.duration_ms ?? undefined}
          copyLabel={t('chat.code_copy')} copiedLabel={t('chat.code_copied')} runningLabel={t('chat.activity_running')} />
      )}
    </Stack>
  );
}
