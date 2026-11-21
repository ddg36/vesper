import { CodePreview, CodeView, Markdown } from './Markdown.tsx';

export function Demo() {
  return <>
    <Markdown text={'# Markdown\n\nSome **bold**, *italic*, `code` and a [link](https://example.com).\n\n- [x] done\n- [ ] todo\n  - nested\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nconsole.log("hi")\n```\n\n> quoted'} />
    <CodeView lang="diff" text={' 1  fn main() {\n-2      println!("old");\n+2      println!("new");\n 3  }'} />
    <CodeView lang="stderr" tone="error" text={'Traceback (most recent call last):\n  NameError: name "x" is not defined'} />
    <CodePreview lang="html" text={'<h1 style="font-family:sans-serif">A page</h1><button onclick="this.textContent=\'clicked\'">Click</button>'} />
  </>;
}
