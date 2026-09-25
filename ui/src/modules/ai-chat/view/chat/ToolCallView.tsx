// One tool call in the transcript: a one-line summary that opens to a view
// made for that tool (diff for edit, command + output for bash, results for
// web search, a link to the note for notes.*), JSON for anything else.
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '/ui/components/basics/accordion/Accordion.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { TypographyInlineCode, TypographyLink, TypographyList, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { navigate } from '../../../../navigate';

export interface CallView { name: string; args: any; status: 'running' | 'done' | 'error' | 'cancelled'; output: string; details?: any }

const short = (text: unknown, max = 80) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** What the call is about, shown next to its name. */
function summary({ name, args }: CallView): string {
  switch (name) {
    case 'bash': return short(args?.command);
    case 'read': case 'write': case 'edit': case 'ls': return short(args?.path ?? '.');
    case 'grep': case 'find': return short(`${args?.pattern ?? ''} ${args?.path ?? ''}`);
    case 'vesper_web_search': return short(args?.query);
    case 'vesper_web_fetch': return short(args?.url);
    default: return '';
  }
}

function Body({ call }: { call: CallView }) {
  const { name, args, output, details } = call;
  switch (name) {
    case 'bash':
      return <><CodeView lang="bash" text={`$ ${args?.command ?? ''}`} />{output && <CodeView lang="output" text={output} />}</>;
    case 'edit':
      return details?.diff ? <CodeView lang="diff" text={details.diff} /> : <CodeView lang="json" text={JSON.stringify(args?.edits ?? args, null, 2)} />;
    case 'write':
      return <CodeView lang={String(args?.path ?? '').split('.').pop() ?? ''} text={String(args?.content ?? '')} />;
    case 'vesper_web_search':
      return (
        <TypographyList>
          {(details?.results ?? []).map((r: any, i: number) => (
            <li key={i}><TypographyLink href={r.url}>{r.title || r.url}</TypographyLink>{r.snippet && <TypographyMuted>{r.snippet}</TypographyMuted>}</li>
          ))}
        </TypographyList>
      );
    case 'vesper_web_fetch':
      return (
        <>
          {details?.url && <TypographyLink href={details.url}>{details.title || details.url}</TypographyLink>}
          <CodeView lang="text" text={short(details?.text ?? output, 1500)} />
        </>
      );
    default:
      if (name.startsWith('vesper_notes_') && (details?.note_id || args?.note_id)) {
        const id = details?.note_id ?? args.note_id;
        return (
          <>
            <Button size="sm" variant="ghost" icon="note" onClick={() => navigate({ view: 'scratchpad', id })}>{t('chat.open_note')}</Button>
            {output && <CodeView lang="text" text={short(output, 1500)} />}
          </>
        );
      }
      return <><CodeView lang="json" text={JSON.stringify(args, null, 2)} />{output && <CodeView lang="output" text={output} />}</>;
  }
}

export function ToolCallView({ call, open }: { call: CallView; open?: boolean }) {
  const about = summary(call);
  return (
    <Accordion defaultValue={open ? 'tool' : undefined} className={`vesper-chat-tool is-${call.status}`}>
      <AccordionItem value="tool">
        <AccordionTrigger>
          {call.status === 'running' && <Spinner size={12} />} <TypographyInlineCode>{call.name.replace(/^vesper_/, '')}</TypographyInlineCode>
          {about && <span class="vesper-tool-about">{about}</span>}
          {call.status === 'error' && <Badge variant="destructive">{t('chat.tool_failed')}</Badge>}
          {call.status === 'cancelled' && <Badge variant="destructive">{t('chat.tool_cancelled')}</Badge>}
        </AccordionTrigger>
        <AccordionContent><Body call={call} /></AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
