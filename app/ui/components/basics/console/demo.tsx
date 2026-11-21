import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Console } from './Console.tsx';

const SCRIPT = 'cd /tmp/aiextract\nfor f in *.AppImage; do\n  echo "== $f"; ./"$f" --appimage-offset\ndone';
const LINES = ['== Vesper-x86_64.AppImage', '188392', '== Aurora-x86_64.AppImage', '201544'];
const TESTS = '\x1b[32m✔\x1b[39m ansi runs \x1b[2m(0.4ms)\x1b[22m\n\x1b[32m✔\x1b[39m highlight pieces \x1b[2m(1.1ms)\x1b[22m\n\x1b[31m✖\x1b[39m console copy \x1b[2m(0.2ms)\x1b[22m\n\n\x1b[1mtests 3\x1b[22m · \x1b[92mpass 2\x1b[39m · \x1b[1;31mfail 1\x1b[0m';
const DIFF = '  12   const elapsed = (ms: number) =>\n  13 - (ms < 1000 ? `${ms}ms` : `${ms / 1000}s`);\n  13 + (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);\n  14 ';
const FILE = "export function hello(name: string) {\n  return `hi ${name}`; // from the write tool\n}";
const GIT = 'On branch feat/console\nChanges not staged for commit:\n\t\x1b[31mmodified:   ui/components/basics/console/Console.tsx\x1b[m\n\nUntracked files:\n\t\x1b[31mui/components/basics/console/ansi.ts\x1b[m';
const GREP = 'ui/src/modules/ai-chat/view/chat/ToolCallView.tsx:44:  case \'bash\':\nui/components/basics/console/Console.tsx:61:export function Console(\nui/components/basics/console/demo.tsx:9:const TESTS = …';

export function Demo() {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (shown >= LINES.length) return;
    const timer = setTimeout(() => setShown(n => n + 1), 700);
    return () => clearTimeout(timer);
  }, [shown]);
  const running = shown < LINES.length;
  return (
    <Stack gap={3}>
      <TypographyMuted>block — bash</TypographyMuted>
      <Console command="ls -la /tmp/aiextract" output={'total 9284\ndrwxrwxr-x  2 deml deml    4096 .\n-rwxrwxr-x  1 deml deml 8972792 Vesper-x86_64.AppImage'} exitCode={0} duration={42} />
      <Console command="appimage-extract Vesper-x86_64.AppImage" stderr="/bin/bash: line 1: appimage-extract: command not found" exitCode={127} duration={1340} />
      <Console command="node --test ui/components/basics/**/*.test.ts" output={TESTS} exitCode={1} duration={612} />
      <Console command={SCRIPT} output={LINES.slice(0, shown).join('\n')} running={running} {...(!running && { exitCode: 0, duration: 2800 })} />
      <Button variant="outline" icon="play" disabled={running} onClick={() => setShown(0)}>Run again</Button>
      <TypographyMuted>powerline — git</TypographyMuted>
      <Console variant="powerline" context={['~/aurora', '⎇ git']} command="git status" output={GIT} exitCode={0} />
      <TypographyMuted>window — edit</TypographyMuted>
      <Console variant="window" title="ui/components/basics/console/Console.tsx — 1 change" command="edit ui/components/basics/console/Console.tsx" output={DIFF} outputLang="diff" />
      <TypographyMuted>zsh — write</TypographyMuted>
      <Console variant="zsh" context={['~/aurora/vesper', 'write']} command={"cat > ui/hello.ts << 'EOF'"} output={FILE} outputLang="ts" />
      <TypographyMuted>retro — grep / find / ls</TypographyMuted>
      <Console variant="retro" command={"grep -rn 'Console' ui"} output={GREP} running={running} />
    </Stack>
  );
}
