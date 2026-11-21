const html = (...args) => globalThis.html(...args);

// Tarjeta reutilizable para contenido tipo "widget": icono + titulo/subtitulo,
// cuerpo libre, fila de acciones. Nace para que las notificaciones del
// NotifCenter dejen de ser filas de texto plano y sean widgets reales
// (icono + info + accion, todo en una tarjeta) -- pero es generico: cualquier
// mini-UI futura (Home, un panel, etc.) puede montarse sobre esto en vez de
// reinventar el borde/fondo/spacing cada vez.
export function Widget({ icon, title, subtitle, tone = 'default', children, actions }) {
  return html`
    <div class=${`au-widget au-widget-${tone}`}>
      ${(icon || title || subtitle) && html`
        <div class="au-widget-head">
          ${icon && html`<span class="au-widget-icon">${icon}</span>`}
          <div class="au-widget-titles">
            ${title && html`<div class="au-widget-title">${title}</div>`}
            ${subtitle && html`<div class="au-widget-subtitle">${subtitle}</div>`}
          </div>
        </div>
      `}
      ${children != null && html`<div class="au-widget-body">${children}</div>`}
      ${actions && html`<div class="au-widget-actions">${actions}</div>`}
    </div>
  `;
}

export default Widget;
