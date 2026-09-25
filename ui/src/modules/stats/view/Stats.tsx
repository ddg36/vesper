// Stats tab: the person's Pi runs over a range — headline numbers, tokens
// per day (one series, the accent) and a table per model.
import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Bar, BarChart, CartesianGrid, ChartContainer, ChartTooltip, ChartTooltipContent, XAxis } from '/ui/components/basics/chart/Chart.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Grid, Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyH3 } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { fillDays } from '../scripts/days';
import { useUsage } from '../scripts/stats';
import './stats.css';

const RANGES = [7, 30, 90];
const num = (n: number) => n.toLocaleString();
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const cost = (usd: number) => `$${usd.toFixed(usd < 1 ? 4 : 2)}`;
const time = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card size="sm" className="vesper-stats-tile">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="vesper-stats-value">{value}</CardTitle>
      </CardHeader>
      {hint && <CardContent><span class="vesper-stats-hint">{hint}</span></CardContent>}
    </Card>
  );
}

export function Stats() {
  const [days, setDays] = useState(30);
  const { usage, error } = useUsage(days);
  const series = usage ? fillDays(usage.per_day, days) : [];
  const tot = usage?.totals;
  return (
    <Stack gap={4} className="vesper-stats">
      <Row gap={3} wrap justify="between">
        <TypographyH3>{t('stats.title')}</TypographyH3>
        <ToggleGroup value={String(days)} onValueChange={(v: string | null) => v && setDays(Number(v))} aria-label={t('stats.range')}>
          {RANGES.map(r => <ToggleGroupItem key={r} value={String(r)}>{t('stats.days', { days: r })}</ToggleGroupItem>)}
        </ToggleGroup>
      </Row>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      {!usage && !error && <Spinner />}
      {tot && tot.runs === 0 && (
        <Empty><EmptyHeader><EmptyMedia icon="chart" /><EmptyTitle>{t('stats.none')}</EmptyTitle></EmptyHeader></Empty>
      )}
      {tot && tot.runs > 0 && (
        <>
          <Grid gap={3} min="170px">
            <Tile label={t('stats.runs')} value={num(tot.runs)} hint={t('stats.tool_calls', { count: num(tot.tool_calls) })} />
            <Tile label={t('stats.tokens')} value={short(tot.input + tot.output)} hint={t('stats.tokens_split', { input: short(tot.input), output: short(tot.output), cache: short(tot.cache_read) })} />
            <Tile label={t('stats.cost')} value={cost(tot.cost)} />
            <Tile label={t('stats.time')} value={time(tot.duration_ms)} />
          </Grid>
          <Card>
            <CardHeader><CardTitle>{t('stats.per_day')}</CardTitle></CardHeader>
            <CardContent>
              <ChartContainer config={{ tokens: { label: t('stats.tokens'), color: 'var(--vesper-accent)' } }} className="vesper-stats-chart">
                <BarChart data={series}>
                  <CartesianGrid />
                  <XAxis dataKey="day" tickFormatter={(d: string) => d.slice(5)} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <Bar dataKey="tokens" radius={4} />
                </BarChart>
              </ChartContainer>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{t('stats.per_model')}</CardTitle></CardHeader>
            <CardContent>
              <div class="vesper-stats-table">
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>{t('stats.model')}</TableHead><TableHead>{t('stats.runs')}</TableHead>
                    <TableHead>{t('stats.tokens')}</TableHead><TableHead>{t('stats.cost')}</TableHead><TableHead>{t('stats.time')}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {usage!.per_model.map(m => (
                      <TableRow key={`${m.provider}/${m.model}`}>
                        <TableCell>{m.model}<span class="vesper-stats-hint"> · {m.provider}</span></TableCell>
                        <TableCell>{num(m.totals.runs)}</TableCell>
                        <TableCell>{short(m.totals.input + m.totals.output)}</TableCell>
                        <TableCell>{cost(m.totals.cost)}</TableCell>
                        <TableCell>{time(m.totals.duration_ms)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </Stack>
  );
}
