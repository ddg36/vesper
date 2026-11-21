import { h } from 'preact';
import { NarrativeText } from './NarrativeText';
import './fonts.css';
import './NarrativeText.css';

export function Demo() {
  return (
    <div style={{ padding: '40px', background: 'var(--vesper-bg, #1a1a1a)', color: 'var(--vesper-text, #fff)', minHeight: '100vh' }}>
      <h1 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '0.5rem', color: '#888', textTransform: 'uppercase', letterSpacing: '0.1em' }}>Typography Showcase</h1>
      <p style={{ fontSize: '12px', color: '#666', marginBottom: '2rem' }}>normal=blanquito sin modificador | *cursiva*=dim inclinadita | **bold**=vesper accent</p>

      <section style={{ marginBottom: '3rem', padding: '2rem', background: 'rgba(255,255,255,0.05)', borderRadius: '8px', border: '1px solid #333' }}>
        <h2 style={{ fontSize: '0.875rem', fontWeight: 600, marginBottom: '1.5rem', color: '#aaa' }}>Tipos de texto - parser * ** *** ""</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <NarrativeText variant="body">normal sin modificador, blanquito var(--vesper-text-dynamic) weight 400 normal</NarrativeText>
          <NarrativeText variant="body">*cursiva inclinadita* un poco mas oscura var(--vesper-text-dim) italic 400</NarrativeText>
          <NarrativeText variant="body">**bold con color vesper** solo este lleva modificador de color var(--vesper-accent)</NarrativeText>
          <NarrativeText variant="body">***bold + cursiva inclinada*** con color vesper</NarrativeText>
          <NarrativeText variant="body">"dialogo entre comillas" blanquito normal</NarrativeText>
          <NarrativeText variant="body">Texto mixto: normal luego *se inclina hacia ti* y luego **se pone intenso con vesper** y vuelve a normal.</NarrativeText>
        </div>
      </section>

      <section style={{ marginBottom: '3rem' }}>
        <h2 style={{ fontSize: '0.875rem', fontWeight: 600, marginBottom: '1rem', color: '#aaa' }}>Body Text (raw vars)</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ font: 'var(--vesper-type-body)', color: 'var(--vesper-text-dynamic)', fontWeight: 'var(--vesper-weight-dynamic, 400)' }}>Body: color: var(--vesper-text-dynamic) + weight dinamico</div>
          <div style={{ font: 'var(--vesper-type-body-lg)', color: 'var(--vesper-text-dynamic)', fontWeight: 'var(--vesper-weight-dynamic, 400)' }}>Body-lg: mismo color dinamico</div>
          <div style={{ font: 'var(--vesper-type-body-sm)', color: 'var(--vesper-text-dynamic)' }}>Body-sm: Good for secondary</div>
        </div>
      </section>

      <section style={{ marginBottom: '3rem', padding: '2rem', background: 'rgba(255,255,255,0.05)', borderRadius: '8px', border: '1px solid #333' }}>
        <h2 style={{ fontSize: '0.875rem', fontWeight: 600, marginBottom: '1.5rem', color: '#aaa' }}>NarrativeText Component (reusa vesper fonts)</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          <NarrativeText variant="body-lg">
            body-lg: Reutiliza --vesper-type-body-lg y respeta el data-text-mode actual. Ahora en bold se ve mas grueso, en terminal verde.
          </NarrativeText>
          <NarrativeText variant="body">
            body normal - ideal para parrafos largos. Inter self-hosted, sin pedir nada a internet.
          </NarrativeText>
          <NarrativeText variant="body-sm">
            body-sm para detalles secundarios.
          </NarrativeText>
          <NarrativeText variant="quote">
            "La tipografia es la voz del sistema" - quote con italica y borde usando --vesper-border.
          </NarrativeText>
          <NarrativeText variant="caption">
            caption - timestamp o metadata narrativa
          </NarrativeText>
        </div>
      </section>

      <section style={{ marginBottom: '3rem' }}>
        <h2 style={{ fontSize: '0.875rem', fontWeight: 600, marginBottom: '1rem', color: '#aaa' }}>UI & Metadata</h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ font: 'var(--vesper-type-label)', color: 'var(--vesper-text-dynamic)' }}>Label (Uppercase/Bold feel)</div>
          <div style={{ font: 'var(--vesper-type-caption)', color: 'var(--vesper-text-dynamic)' }}>Caption text for small details</div>
          <div style={{ font: 'var(--vesper-type-caption-mono)', color: 'var(--vesper-text-dynamic)' }}>Caption Mono (for timestamps/small data)</div>
        </div>
      </section>
    </div>
  );
}
