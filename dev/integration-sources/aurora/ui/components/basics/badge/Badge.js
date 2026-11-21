const { html } = globalThis;

export function Badge({ variant = 'default', className = '', children }) {
  const cls = ['au-badge', `au-badge-${variant}`, className].filter(Boolean).join(' ');
  return html`<span class=${cls}>${children}</span>`;
}


import { Icon } from '/ui/components/basics/_shared/Icon.js';

export function Demo() {
  return html`
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center gap-2">
        <${Badge}>Default<//>
        <${Badge} variant="secondary">Secondary<//>
        <${Badge} variant="destructive">Destructive<//>
        <${Badge} variant="outline">Outline<//>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <${Badge} variant="secondary">
          <${Icon} name="check" size=${12} />
          Verified
        <//>
        <${Badge} variant="outline">
          Bookmark
          <${Icon} name="bookmark" size=${12} />
        <//>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <${Badge} className="au-badge-blue">Blue<//>
        <${Badge} className="au-badge-green">Green<//>
        <${Badge} className="au-badge-sky">Sky<//>
        <${Badge} className="au-badge-purple">Purple<//>
        <${Badge} className="au-badge-red">Red<//>
      </div>
    </div>
  `;
}
