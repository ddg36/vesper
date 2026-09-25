// Frame: the bottom line. vesper's Pis (running / working), features that
// failed to start, and the machine — CPU, RAM, GPU memory (whether a local
// model fits) — with the details on hover.
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Spacer } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../i18n';
import { useStatus } from '../scripts/status';
import './footer.css';

const gb = (mb: number | null) => (mb == null ? '?' : (mb / 1024).toFixed(1));
const pct = (used: number | null, total: number | null) => (used != null && total ? Math.round((used / total) * 100) : null);

function Meter({ icon, label, value, percent, title }: { icon: string; label: string; value: string; percent: number | null; title: string }) {
  const tone = percent == null ? '' : percent >= 90 ? ' is-high' : percent >= 70 ? ' is-mid' : '';
  return (
    <Row as="span" gap={1} className={`vesper-footer-meter${tone}`} title={title}>
      <Icon name={icon} size={12} /> <span class="vesper-footer-label">{label}</span> {value}
    </Row>
  );
}

export function Footer() {
  const status = useStatus();
  if (!status) return <footer class="vesper-footer" />;
  const { cpu, ram, gpus } = status.machine;
  const broken = Object.entries(status.broken_features);
  return (
    <Row as="footer" gap={3} className="vesper-footer">
      <Row as="span" gap={1} title={t('footer.pi_title', { running: status.pi.running, busy: status.pi.busy })}>
        <Icon name="bot" size={12} /> {t('footer.pi', { running: status.pi.running })}
        {status.pi.busy > 0 && <Badge variant="secondary">{t('footer.working', { count: status.pi.busy })}</Badge>}
      </Row>
      {broken.length > 0 && (
        <Badge variant="destructive" title={broken.map(([f, e]) => `${f}: ${e}`).join('\n')}>{t('footer.broken', { count: broken.length })}</Badge>
      )}
      <Spacer />
      <Meter icon="cpu" label="CPU" value={`${Math.round(cpu.usage)}%`} percent={cpu.usage}
        title={t('footer.cpu_title', { threads: cpu.threads, temp: cpu.temp == null ? '?' : Math.round(cpu.temp) })} />
      <Meter icon="layers" label="RAM" value={`${gb(ram.used_mb)}/${gb(ram.total_mb)} GB`} percent={pct(ram.used_mb, ram.total_mb)} title={t('footer.ram_title')} />
      {gpus.map((g, i) => (
        <Meter key={i} icon="spark" label={gpus.length > 1 ? `GPU${i}` : 'GPU'} value={`${gb(g.mem_used_mb)}/${gb(g.mem_total_mb)} GB`} percent={pct(g.mem_used_mb, g.mem_total_mb)}
          title={t('footer.gpu_title', { name: g.name, usage: g.usage ?? '?', temp: g.temp ?? '?', power: g.power_w ?? '?' })} />
      ))}
    </Row>
  );
}
