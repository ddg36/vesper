const { html } = globalThis;

// aspect-ratio nativo (CSS moderno) en vez del viejo hack de padding-top --
// más simple, y ya lo soportan todos los navegadores que corren Aurora.
export function AspectRatio({ ratio = 16 / 9, className = '', style = '', children }) {
  return html`
    <div class=${['au-aspect-ratio', className].filter(Boolean).join(' ')} style=${`--au-ratio:${ratio};${style}`}>
      ${children}
    </div>
  `;
}


const IMG ='https://images.unsplash.com/photo-1516117172878-fd2c41f4a759?w=800&dpr=2&q=80';

export function Demo() {
  return html`
    <div class="au-aspect-ratio-demo-grid">
      <div>
        <p class="au-aspect-ratio-demo-label">16:9 -- ratio={16 / 9}</p>
        <${AspectRatio} ratio=${16 / 9} className="au-aspect-ratio-demo">
          <img src=${IMG} alt="Paisaje 16:9" />
        <//>
      </div>
      <div>
        <p class="au-aspect-ratio-demo-label">Square -- ratio={1 / 1}</p>
        <${AspectRatio} ratio=${1 / 1} className="au-aspect-ratio-demo">
          <img src=${IMG} alt="Paisaje cuadrado" />
        <//>
      </div>
      <div>
        <p class="au-aspect-ratio-demo-label">Portrait -- ratio={9 / 16}</p>
        <${AspectRatio} ratio=${9 / 16} className="au-aspect-ratio-demo">
          <img src=${IMG} alt="Paisaje vertical" />
        <//>
      </div>
    </div>
  `;
}
