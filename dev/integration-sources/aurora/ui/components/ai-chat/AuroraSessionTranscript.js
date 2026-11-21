const html = (...args) => globalThis.html(...args);

export function AuroraSessionTranscript({
  messages = [],
  label = 'Sesión',
  renderContent = value => String(value || ''),
  emptyText = 'Esta sesión todavía no tiene mensajes capturados en Aurora Chat.',
}) {
  const visible = messages.filter(message => message && message.role !== 'system').slice(-40);
  return html`
    <div class="" role="log" aria-label=${`Aurora Chat · ${label}`}>
      <header class="">
        <span class="">A</span>
        <span><strong>Aurora Chat</strong><small>${label}</small></span>
      </header>
      <div class="">
        ${visible.length === 0 ? html`
          <div class="">${emptyText}</div>
        ` : visible.map((message, index) => html`
          <article key=${message._uiId || message.id || `${message.role}:${index}`}
            class=${`is-${message.role}`}>
            <span class="">${message.role === 'user' ? 'Tú' : label}</span>
            <div dangerouslySetInnerHTML=${{ __html: renderContent(message.content || message._toolText || '') }}></div>
          </article>
        `)}
      </div>
    </div>
  `;
}
