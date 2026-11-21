const { html } = globalThis;
const { useState } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

function toValueList(value, multiple) {
  if (value == null) return [];
  const list = Array.isArray(value) ? value : [value];
  return multiple ? list : list.slice(0, 1);
}

// Root: no usa Context -- clona cada AccordionItem hijo pasándole open/onToggle
// según su `value`. Mismo patrón simple que el resto de Aurora (sin Provider).
export function Accordion({ multiple = false, defaultValue, value, onValueChange, className = '', children }) {
  const [internalValue, setInternalValue] = useState(() => toValueList(defaultValue, multiple));
  const controlled = value !== undefined;
  const openValues = controlled ? toValueList(value, multiple) : internalValue;

  function toggle(itemValue) {
    const isOpen = openValues.includes(itemValue);
    const next = multiple
      ? (isOpen ? openValues.filter(v => v !== itemValue) : [...openValues, itemValue])
      : (isOpen ? [] : [itemValue]);
    if (!controlled) setInternalValue(next);
    onValueChange?.(multiple ? next : (next[0] ?? null));
  }

  const items = (Array.isArray(children) ? children : [children]).filter(Boolean);
  return html`
    <div class=${`au-accordion ${className}`}>
      ${items.map(item => cloneElement(item, {
        open: openValues.includes(item.props.value),
        onToggle: () => toggle(item.props.value),
      }))}
    </div>
  `;
}

export function AccordionItem({ value, disabled = false, open, onToggle, className = '', children }) {
  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  const cls = ['au-accordion-item', open ? 'is-open' : '', disabled ? 'is-disabled' : '', className].filter(Boolean).join(' ');
  return html`
    <div class=${cls}>
      ${kids.map(child => cloneElement(child, { open, disabled, onToggle: disabled ? undefined : onToggle }))}
    </div>
  `;
}

export function AccordionTrigger({ open, onToggle, disabled, children }) {
  return html`
    <button type="button" class="au-accordion-trigger" disabled=${!!disabled} aria-expanded=${!!open} onClick=${onToggle}>
      <span class="au-accordion-trigger-label">${children}</span>
      <${Icon} class=${`au-accordion-chevron ${open ? 'is-open' : ''}`} name="chevronDown" size=${14} />
    </button>
  `;
}

export function AccordionContent({ open, children }) {
  if (!open) return null;
  return html`<div class="au-accordion-content">${children}</div>`;
}




const DEMO_ITEMS = [
  {
    value: 'notifications',
    trigger: 'Notification Settings',
    content: 'Manage how you receive notifications. You can enable email alerts for updates or push notifications for mobile devices.',
  },
  {
    value: 'privacy',
    trigger: 'Privacy & Security',
    content: 'Control your privacy settings and security preferences. Enable two-factor authentication, manage connected devices, review active sessions, and configure data sharing preferences.',
  },
  {
    value: 'billing',
    trigger: 'Billing & Subscription',
    content: 'View your current plan, payment history, and upcoming invoices. Update your payment method, change your subscription tier, or cancel your subscription.',
  },
];

export function Demo() {
  return html`
    <${Accordion} multiple defaultValue=${['notifications']}>
      ${DEMO_ITEMS.map(item => html`
        <${AccordionItem} key=${item.value} value=${item.value}>
          <${AccordionTrigger}>${item.trigger}<//>
          <${AccordionContent}>${item.content}<//>
        <//>
      `)}
    <//>
  `;
}
