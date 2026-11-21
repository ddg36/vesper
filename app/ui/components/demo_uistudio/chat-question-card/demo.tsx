// Experimental, local-only alternative to the Pi selection dialog.
// The examples use simulated data and do not answer real Pi requests.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';

type Question = { title: string; options: string[] };

function QuestionExample({ question, vertical = false, freeText = false }: { question: Question; vertical?: boolean; freeText?: boolean }) {
  const [answer, setAnswer] = useState<string | null>(null);
  const [customAnswer, setCustomAnswer] = useState('');
  return (
    <Stack gap={2} w="fill">
      <TypographyMuted>The conversation stays visible while the question is waiting.</TypographyMuted>
      {answer === null ? (
        <Card size="sm">
          <CardHeader>
            <CardTitle>{question.title}</CardTitle>
            <CardDescription>Iris asks</CardDescription>
          </CardHeader>
          <CardContent>
            <Stack maxH={180} overflow="scroll-y">
              {vertical ? (
                <Stack gap={2}>
                  {question.options.map(option => (
                    <Button key={option} size="sm" variant="outline" onClick={() => setAnswer(option)}>{option}</Button>
                  ))}
                </Stack>
              ) : (
                <Row gap={2} wrap>
                  {question.options.map(option => (
                    <Button key={option} size="sm" variant="outline" onClick={() => setAnswer(option)}>{option}</Button>
                  ))}
                </Row>
              )}
              {freeText && (
                <Stack as="form" gap={2} onSubmit={(event: Event) => { event.preventDefault(); if (customAnswer.trim()) setAnswer(customAnswer.trim()); }}>
                  <Input aria-label="Write your own answer" placeholder="Or write your own answer…" value={customAnswer} onInput={(event: Event) => setCustomAnswer((event.currentTarget as HTMLInputElement).value)} />
                  <Row><Button type="submit" size="sm" variant="primary" disabled={!customAnswer.trim()}>Send answer</Button></Row>
                </Stack>
              )}
            </Stack>
          </CardContent>
          <CardFooter>
            <Button size="sm" variant="ghost" onClick={() => setAnswer('Cancelled')}>Cancel</Button>
          </CardFooter>
        </Card>
      ) : (
        <Row gap={2} wrap align="center">
          <TypographyMuted>Example response: {answer}</TypographyMuted>
          <Button size="sm" variant="ghost" onClick={() => setAnswer(null)}>Try again</Button>
        </Row>
      )}
      <Input aria-label="Example message" placeholder="Write a message…" />
    </Stack>
  );
}

export function Demo() {
  return (
    <Stack gap={5} w="fill" maxW={620}>
      <TypographyMuted>Experimental alternative · simulated responses only</TypographyMuted>
      <QuestionExample question={{ title: 'Which style do you prefer?', options: ['Anime', 'Realistic', 'Watercolor'] }} />
      <TypographyMuted>Narrow layout with longer options</TypographyMuted>
      <Stack w="fill" maxW={320}>
        <QuestionExample question={{ title: 'How should we continue?', options: ['Explore a compact layout', 'Keep the existing dialog', 'Compare both alternatives', 'Decide later'] }} />
      </Stack>
      <TypographyMuted>Long answers, one per row</TypographyMuted>
      <QuestionExample vertical question={{ title: 'How should the project move forward?', options: ['Review the current architecture before changing any components', 'Create an experimental version and compare it with the existing design', 'Keep the current behavior until the new design has been tested'] }} />
      <TypographyMuted>Options with a write-in answer</TypographyMuted>
      <QuestionExample vertical freeText question={{ title: 'What would you like to explore next?', options: ['Try the compact question card', 'Review the long-answer layout'] }} />
    </Stack>
  );
}
