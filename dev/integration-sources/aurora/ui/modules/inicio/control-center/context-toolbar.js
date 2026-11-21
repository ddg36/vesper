const html = (...args) => globalThis.html(...args);

import { Icon } from '../../../components/basics/_shared/Icon.js';
import { Badge } from '../../../components/basics/badge/Badge.js';
import { Button } from '../../../components/basics/button/Button.js';
import { NativeSelect } from '../../../components/basics/native-select/NativeSelect.js';
import { Separator } from '../../../components/basics/separator/Separator.js';

function optionShape(option) {
  if (option && typeof option === 'object') return {
    value: String(option.value ?? option.id ?? ''),
    label: String(option.label ?? option.title ?? option.value ?? option.id ?? ''),
  };
  return { value: String(option ?? ''), label: String(option ?? '') };
}

export function HomeContextToolbar({ descriptor = null } = {}) {
  const items = Array.isArray(descriptor?.items) ? descriptor.items.filter(Boolean) : [];
  if (!items.length) return null;

  return html`
    <div class="flex items-center gap-2 flex-wrap" aria-label=${descriptor?.ariaLabel || 'Herramientas contextuales'}>
      ${items.map(item => {
        const type = String(item.type || 'button');
        if (type === 'spacer') return html`<span key=${item.id || 'spacer'} class="flex-1"></span>`;
        if (type === 'divider') return html`<${Separator} key=${item.id || 'divider'} orientation="vertical" className="h-5" />`;
        if (type === 'status') return html`
          <${Badge} key=${item.id || item.label} variant=${item.tone ? 'secondary' : 'outline'} title=${item.title || item.label || ''}>
            ${item.icon && html`<${Icon} name=${item.icon} size=${11}/>`}
            ${item.label || ''}
          <//>
        `;
        if (type === 'select') {
          const options = (Array.isArray(item.options) ? item.options : []).map(optionShape);
          return html`
            <label key=${item.id || item.label} class="flex items-center gap-1 text-[11px]" style="color:var(--aurora-text-dim);" title=${item.title || item.label || ''}>
              ${item.label && html`<span>${item.label}</span>`}
              <${NativeSelect} value=${String(item.value ?? '')} disabled=${item.disabled === true} onChange=${event => item.onChange?.(event.target.value, event)}>
                ${options.map(option => html`<option key=${option.value} value=${option.value}>${option.label}</option>`)}
              <//>
            </label>
          `;
        }
        return html`
          <${Button}
            key=${item.id || item.label}
            variant="outline" size="sm"
            active=${item.toggle ? Boolean(item.active) : undefined}
            disabled=${item.disabled === true}
            title=${item.title || item.label || ''}
            icon=${item.icon || undefined}
            onClick=${event => item.onClick?.(event)}
          >${item.label || ''}<//>
        `;
      })}
    </div>
  `;
}

export default HomeContextToolbar;
