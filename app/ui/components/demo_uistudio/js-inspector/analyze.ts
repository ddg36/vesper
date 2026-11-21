// Conservative static detection. Never executes user JavaScript.
import type { JsEventInfo } from './JsInspector.tsx';

const lineAt = (text: string, at: number) => text.slice(0, at).split('\n').length;
const calls = (body: string, exclude: string) => [...body.matchAll(/\b([a-zA-Z_$][\w$]*)\s*\(/g)]
  .map(m => m[1])
  .filter(name => !['if','for','while','switch','catch','function','return','addEventListener',exclude].includes(name))
  .slice(0, 5).map(name => name + '()');

function functionSteps(text: string, handler: string, from: number): string[] {
  if (!/^[\w$]+$/.test(handler)) {
    const slice = text.slice(from, from + 350);
    return calls(slice.split(/\}\s*\)/)[0] ?? '', 'addEventListener');
  }
  const re = new RegExp('(?:function\\s+' + handler + '\\s*\\([^)]*\\)|(?:const|let|var)\\s+' + handler + '\\s*=\\s*\\([^)]*\\)\\s*=>)\\s*\\{([\\s\\S]{0,650}?)\\}', 'g');
  const match = re.exec(text);
  return match ? calls(match[1], handler) : [];
}

export function jsEventSummaries(source: string, file: string): JsEventInfo[] {
  const events: JsEventInfo[] = [];
  const targets = new Map<string, string>();
  for (const m of source.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*document\.(?:querySelector\s*\(\s*(['"])(.*?)\2\s*\)|getElementById\s*\(\s*(['"])(.*?)\4\s*\))/g)) {
    targets.set(m[1], m[3] || '#' + m[5]);
  }
  const listener = /([\w$]+|document\.querySelector\s*\(\s*(['"])(.*?)\2\s*\)|document\.getElementById\s*\(\s*(['"])(.*?)\4\s*\))\s*\.addEventListener\s*\(\s*(['"])([a-zA-Z]+)\6\s*,\s*([\w$]+|\([^)]*\)\s*=>|function\s*\([^)]*\))/g;
  for (let m = listener.exec(source); m && events.length < 40; m = listener.exec(source)) {
    const receiver = m[1];
    const target = m[3] || (m[5] ? '#' + m[5] : targets.get(receiver) ?? receiver);
    const rawHandler = m[8].trim();
    const handler = /^[\w$]+$/.test(rawHandler) ? rawHandler : '(inline callback)';
    const eventName = m[7];
    const line = lineAt(source, m.index);
    events.push({
      id: String(m.index),
      label: target + ' · ' + eventName,
      target, event: eventName, handler,
      file, line,
      steps: functionSteps(source, handler, m.index),
    });
  }
  // JSX/TSX in Workspace Code uses props such as onClick={handleClick},
  // not DOM addEventListener. Discover direct, source-visible bindings only.
  // JSX component names are NOT assumed to be DOM selectors.
  const jsx = /<([A-Za-z][\w.]*)\b([^<>]{0,1200}?)\bon([A-Z][a-zA-Z]+)\s*=\s*\{([^}]{1,320})\}/g;
  for (let m = jsx.exec(source); m && events.length < 40; m = jsx.exec(source)) {
    const expression = m[4].trim();
    const named = /^[A-Za-z_$][\w$.]*$/.test(expression);
    const handler = named ? expression : '(inline JSX callback)';
    const id = /\bid\s*=\s*['"]([^'"]+)['"]/.exec(m[2]);
    const target = id ? '#' + id[1] : '<' + m[1] + '>';
    const eventName = m[3].toLowerCase();
    const at = m.index + m[0].indexOf('on' + m[3]);
    const line = lineAt(source, at);
    events.push({ id: 'jsx-' + at, label: target + ' · ' + eventName,
      target, event: eventName, handler, file, line,
      steps: named ? functionSteps(source, handler, at) : calls(expression, ''),
    });
  }
  return events;
}
