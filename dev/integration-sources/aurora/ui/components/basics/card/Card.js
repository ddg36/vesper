const { html } = globalThis;

export function Card({ size = 'default', className = '', style, children }) {
  const cls = ['au-card', size === 'sm' && 'au-card-sm', className].filter(Boolean).join(' ');
  return html`<div class=${cls} style=${style}>${children}</div>`;
}

export function CardHeader({ className = '', children }) {
  return html`<div class=${['au-card-header', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function CardTitle({ className = '', children }) {
  return html`<h3 class=${['au-card-title', className].filter(Boolean).join(' ')}>${children}</h3>`;
}

export function CardDescription({ className = '', children }) {
  return html`<p class=${['au-card-description', className].filter(Boolean).join(' ')}>${children}</p>`;
}

// Va en la esquina del header (ej: botón/menú de acción) -- header pasa a
// grid de 2 columnas cuando esto está presente.
export function CardAction({ className = '', children }) {
  return html`<div class=${['au-card-action', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function CardContent({ className = '', children }) {
  return html`<div class=${['au-card-content', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function CardFooter({ className = '', children }) {
  return html`<div class=${['au-card-footer', className].filter(Boolean).join(' ')}>${children}</div>`;
}


import { Button } from '/ui/components/basics/button/Button.js';

export function Demo() {
  return html`
    <div class="flex flex-col gap-4" style="max-width:360px;">
      <${Card}>
        <${CardHeader}>
          <${CardTitle}>Iniciá sesión en tu cuenta<//>
          <${CardDescription}>Ingresá tu email para acceder<//>
          <${CardAction}>
            <${Button} variant="link" size="sm">Registrarme<//>
          <//>
        <//>
        <${CardContent}>
          <div class="flex flex-col gap-3">
            <div class="flex flex-col gap-1">
              <label style="font-size:12.5px;color:var(--aurora-text-dim);">Email<//>
              <input type="email" placeholder="vos@ejemplo.com" class="au-card-demo-input" />
            <//>
            <div class="flex flex-col gap-1">
              <label style="font-size:12.5px;color:var(--aurora-text-dim);">Contraseña<//>
              <input type="password" placeholder="••••••••" class="au-card-demo-input" />
            <//>
          <//>
        <//>
        <${CardFooter}>
          <${Button} variant="primary">Ingresar<//>
          <${Button} variant="outline">Ingresar con Google<//>
        <//>
      <//>

      <${Card} size="sm">
        <${CardHeader}>
          <${CardTitle}>Tamaño chico<//>
          <${CardDescription}>size="sm" -- mismo padding y gap, más chicos.<//>
        <//>
        <${CardContent}>
          <p style="margin:0;font-size:13px;color:var(--aurora-text-dim);">Contenido de ejemplo.<//>
        <//>
      <//>

      <${Card} style="--card-spacing:28px;">
        <${CardHeader}>
          <${CardTitle}>Espaciado custom<//>
          <${CardDescription}>style="--card-spacing:28px" -- controla padding y gap de todas las secciones.<//>
        <//>
        <${CardContent}>
          <p style="margin:0;font-size:13px;color:var(--aurora-text-dim);">Más aire alrededor.<//>
        <//>
      <//>

      <${Card}>
        <img class="au-card-image" style="height:140px;" src="https://images.unsplash.com/photo-1615751072497-5f5169febe17?w=600&auto=format&fit=crop&q=60" alt="" />
        <${CardHeader}>
          <${CardTitle}>Con imagen<//>
          <${CardDescription}>Imagen antes del header, sangrando hasta el borde.<//>
        <//>
      <//>

      <${Card}>
        <${CardHeader}>
          <${CardTitle}>Contenido de punta a punta<//>
          <${CardDescription}>Una lista que toca los bordes del card.<//>
        <//>
        <${CardContent} className="au-card-content-edge au-card-content-edge-footer">
          <div class="au-card-demo-list">
            <div class="au-card-demo-list-item">Notificaciones por email<//>
            <div class="au-card-demo-list-item">Notificaciones push<//>
            <div class="au-card-demo-list-item">Resumen semanal<//>
          <//>
        <//>
        <${CardFooter}>
          <${Button} variant="outline">Guardar cambios<//>
        <//>
      <//>
    </div>
  `;
}
