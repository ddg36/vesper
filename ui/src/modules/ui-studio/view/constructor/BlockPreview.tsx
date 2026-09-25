// A block drawn with the real basic it stands for (a Button on the canvas
// is vesper's Button). Basics without editable props yet show their name.
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { TypographyLarge, TypographyMuted, TypographyP } from '/ui/components/basics/typography/Typography.tsx';
import type { Block } from '../../scripts/constructor';

export function BlockPreview({ block }: { block: Block }) {
  const p = block.props as Record<string, any>;
  switch (block.type) {
    case 'button': return <Button variant={p.variant === 'default' ? undefined : p.variant} size={p.size === 'sm' ? 'sm' : undefined} icon={p.icon || undefined} disabled={p.disabled}>{p.text}</Button>;
    case 'badge': return <Badge variant={p.variant}>{p.text}</Badge>;
    case 'input': return <Input type={p.type} placeholder={p.placeholder} value={p.value} readOnly />;
    case 'card': return <Card><CardHeader><CardTitle>{p.title}</CardTitle></CardHeader><CardContent>{p.content}</CardContent></Card>;
    case 'typography': return p.tone === 'large' ? <TypographyLarge>{p.text}</TypographyLarge> : p.tone === 'muted' ? <TypographyMuted>{p.text}</TypographyMuted> : <TypographyP>{p.text}</TypographyP>;
    case 'alert': return <Alert tone={p.tone}>{p.text}</Alert>;
    case 'checkbox': return <Row gap={2}><Checkbox checked={p.checked} />{p.label}</Row>;
    case 'switch': return <Row gap={2}><Switch checked={p.checked} />{p.label}</Row>;
    case 'progress': return <Progress value={Number(p.value)} />;
    case 'layout': {
      const Box = p.direction === 'row' ? Row : Stack;
      return <Box gap={Math.min(6, Math.max(0, Number(p.gap))) as 2}>{Array.from({ length: Math.min(12, Number(p.items) || 0) }, (_, i) => <Badge key={i} variant="outline">{i + 1}</Badge>)}</Box>;
    }
    default: return <Badge variant="outline">{block.type}</Badge>;
  }
}
