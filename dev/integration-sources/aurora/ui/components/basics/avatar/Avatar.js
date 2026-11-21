const { html } = globalThis;
const { useState } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;

// Root: mira qué hijos son AvatarImage/AvatarFallback por su `type` (la
// función misma, Preact la usa como identidad de vnode) y decide cuál
// mostrar según si la imagen cargó, falló, o todavía no se sabe. Mismo
// patrón sin Context que Accordion.
export function Avatar({ className = '', children }) {
  const [status, setStatus] = useState('loading'); // loading | loaded | error
  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);

  return html`
    <span class=${['au-avatar', className].filter(Boolean).join(' ')}>
      ${kids.map(child => {
        if (child.type === AvatarImage) {
          if (status === 'error') return null;
          return cloneElement(child, {
            onLoad: () => setStatus('loaded'),
            onError: () => setStatus('error'),
          });
        }
        if (child.type === AvatarFallback) {
          return status === 'loaded' ? null : child;
        }
        return child;
      })}
    </span>
  `;
}

export function AvatarImage({ src, alt = '', className = '', onLoad, onError }) {
  return html`<img class=${['au-avatar-image', className].filter(Boolean).join(' ')} src=${src} alt=${alt} onLoad=${onLoad} onError=${onError} />`;
}

export function AvatarFallback({ children }) {
  return html`<span class="au-avatar-fallback">${children}</span>`;
}

// Punto de estado clavado en la esquina del avatar -- Avatar no necesita
// saber de esto, cae en su rama "cualquier otro hijo, pasar tal cual"
// porque no es Image ni Fallback.
// `status` mapea a los tonos semánticos de Aurora (mismos que Status.js);
// `className` sigue disponible para un color custom que pise el status.
export function AvatarBadge({ status = 'online', className = '' }) {
  const cls = ['au-avatar-badge', `au-avatar-badge-${status}`, className].filter(Boolean).join(' ');
  return html`<span class=${cls} title=${status}></span>`;
}

export function AvatarGroup({ className = '', children }) {
  return html`<div class=${['au-avatar-group', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function AvatarGroupCount({ children }) {
  return html`<span class="au-avatar au-avatar-group-count">${children}</span>`;
}


export function Demo() {
  return html`
    <div class="flex flex-wrap items-center gap-6">
      <${Avatar}>
        <${AvatarImage} src="https://github.com/shadcn.png" alt="@shadcn" className="grayscale" />
        <${AvatarFallback}>CN<//>
      <//>
      <${Avatar}>
        <${AvatarImage} src="https://github.com/evilrabbit.png" alt="@evilrabbit" />
        <${AvatarFallback}>ER<//>
        <${AvatarBadge} status="online" />
      <//>
      <${Avatar}>
        <${AvatarFallback}>OC<//>
        <${AvatarBadge} status="busy" />
      <//>
      <${Avatar}>
        <${AvatarFallback}>AW<//>
        <${AvatarBadge} status="away" />
      <//>
      <${Avatar}>
        <${AvatarFallback}>OF<//>
        <${AvatarBadge} status="offline" />
      <//>
      <${AvatarGroup} className="grayscale">
        <${Avatar}>
          <${AvatarImage} src="https://github.com/shadcn.png" alt="@shadcn" />
          <${AvatarFallback}>CN<//>
        <//>
        <${Avatar}>
          <${AvatarImage} src="https://github.com/maxleiter.png" alt="@maxleiter" />
          <${AvatarFallback}>LR<//>
        <//>
        <${Avatar}>
          <${AvatarImage} src="https://github.com/evilrabbit.png" alt="@evilrabbit" />
          <${AvatarFallback}>ER<//>
        <//>
        <${AvatarGroupCount}>+3<//>
      <//>
    </div>
  `;
}
