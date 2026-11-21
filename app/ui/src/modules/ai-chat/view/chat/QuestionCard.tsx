// Non-modal presentation of Pi's existing select requests.
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../../i18n';
import type { Chat } from '../../scripts/chat/useChat';

export const isQuestion = (dialog: any) => dialog?.method === 'select';

export function QuestionCard({ chat, asker }: { chat: Chat; asker?: { name: string } }) {
  const dialog = chat.dialogs[0];
  if (!isQuestion(dialog)) return null;
  const answer = (reply: { value?: string; cancelled?: boolean }) => { void chat.answer(dialog.id, reply); };
  return (
    <Card size="sm">
      <CardHeader>
        {asker && <CardDescription>{t('chars.asks', { name: asker.name })}</CardDescription>}
        <CardTitle>{dialog.title}</CardTitle>
        {dialog.message && <CardDescription>{dialog.message}</CardDescription>}
      </CardHeader>
      <CardContent>
        <Stack gap={2} maxH={180} overflow="scroll-y">
          {(dialog.options ?? []).map((option: string, index: number) => (
            <Button key={`${index}-${option}`} size="sm" variant="outline" onClick={() => answer({ value: option })}>{option}</Button>
          ))}
        </Stack>
      </CardContent>
      <CardFooter><Button size="sm" variant="ghost" onClick={() => answer({ cancelled: true })}>{t('common.cancel')}</Button></CardFooter>
    </Card>
  );
}
