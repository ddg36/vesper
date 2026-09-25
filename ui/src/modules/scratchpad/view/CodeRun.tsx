// Under a code block: its language, Run, and the last run's output.
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { errorText, t } from '../../../i18n';
import type { Run } from '../scripts/notes';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function CodeRun({ lang, run, onLang, onRun }: { lang: string; run?: Run | 'running'; onLang: (lang: string) => void; onRun: () => void }) {
  const running = run === 'running';
  const done = run && run !== 'running' ? run : null;
  return (
    <div class="vesper-code-run">
      <Row>
        <Input className="vesper-code-lang" value={lang} placeholder={t('scratchpad.code_lang')} aria-label={t('scratchpad.code_lang')}
          onInput={(e: any) => onLang(e.currentTarget.value)} />
        <Button size="sm" variant="ghost" icon="play" disabled={running || !lang.trim()} onClick={onRun}>{t('scratchpad.run')}</Button>
        {running && <Spinner size={14} />}
        {done && <Badge variant={done.ok ? 'outline' : 'destructive'}>{done.ok ? t('scratchpad.run_ok', { ms: done.duration_ms ?? 0 }) : done.error?.startsWith('exit') ? done.error : errorText(done.error ?? '')}</Badge>}
      </Row>
      {done && (done.stdout || done.stderr) && (
        <>
          {done.stdout && <CodeView lang="stdout" text={done.stdout} className="vesper-run-output" />}
          {done.stderr && <CodeView lang="stderr" text={done.stderr} className="vesper-run-output is-stderr" />}
        </>
      )}
    </div>
  );
}
