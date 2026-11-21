import { VesperLogo, VesperMark } from './VesperLogo';

export function Demo() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, padding: 24 }}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
        <VesperLogo size={28} />
        <VesperLogo size={24} />
        <VesperLogo size={20} />
        <VesperMark size={32} />
      </div>
      <div data-surface="nav" style={{ display: 'flex', padding: '12px 16px', borderRadius: 12, alignItems: 'center' }}>
        <VesperLogo size={22} />
      </div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', opacity: 0.7 }}>
        <VesperLogo size={18} />
        <span style={{ fontSize: 12 }}>— minimal V + evening star. vesper is the evening star.</span>
      </div>
    </div>
  );
}
