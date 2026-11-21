const html = (...args) => globalThis.html(...args);
const { useEffect, useState } = globalThis.preactHooks;

import { addReminder, removeReminder, updateReminder } from '../../scripts/home-data.js';

import { Button } from '../../../../components/basics/button/Button.js';
import { Input } from '../../../../components/basics/input/Input.js';
import { Card, CardContent } from '../../../../components/basics/card/Card.js';
import { Item, ItemMedia, ItemContent, ItemTitle, ItemDescription, ItemActions } from '../../../../components/basics/item/Item.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '../../../../components/basics/empty/Empty.js';
import { ToggleGroup, ToggleGroupItem } from '../../../../components/basics/toggle-group/ToggleGroup.js';

function dueLabel(timestamp) {
  if (!timestamp) return 'Sin fecha';
  try {
    return new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(timestamp * 1000));
  } catch (_) { return 'Sin fecha'; }
}

function inToday(timestamp) {
  if (!timestamp) return false;
  const date = new Date(timestamp * 1000);
  const now = new Date();
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
}

const FILTERS = [['today', 'Hoy'], ['upcoming', 'Próximos'], ['recurring', 'Recurrentes'], ['completed', 'Completados']];

export default function RemindersModule({ services, stateStore }) {
  const saved = stateStore.getModuleState('reminders', { filter: 'today', draft: '' }) || {};
  const [filter, setFilter] = useState(saved.filter || 'today');
  const [text, setText] = useState(saved.draft || '');
  const [due, setDue] = useState('');

  useEffect(() => { stateStore.patchModuleState('reminders', { filter, draft: text }); }, [filter, text]);

  const mutate = async work => {
    try { await work(); await services.refreshPersonal(); }
    catch (error) { services.setNotice(error?.message || String(error)); }
  };

  const submit = async event => {
    event.preventDefault();
    if (!text.trim()) return;
    await mutate(() => addReminder({ text: text.trim(), due_at: due ? Math.floor(new Date(due).getTime() / 1000) : null }));
    setText(''); setDue('');
  };

  const reminders = services.personal.reminders || [];
  const visible = reminders.filter(item => {
    if (filter === 'completed') return item.done;
    if (filter === 'recurring') return Boolean(item.recurring || item.recurrence);
    if (filter === 'today') return !item.done && (inToday(item.due_at) || !item.due_at);
    return !item.done;
  });

  return html`
    <div class="flex flex-col gap-6 w-full max-w-[900px] mx-auto px-6 py-10">
      <div class="flex items-center gap-3">
        <${ItemMedia} icon="bell" className="w-[34px] h-[34px]" />
        <div>
          <h1 class="text-lg font-semibold m-0" style="color:var(--aurora-text);">Reminders</h1>
          <p class="text-xs m-0 mt-0.5" style="color:var(--aurora-text-dim);">Captura algo en segundos y vuelve a tu trabajo.</p>
        </div>
      </div>

      <form class="flex flex-wrap gap-2" onSubmit=${submit}>
        <${Input} value=${text} onInput=${event => setText(event.currentTarget.value)} placeholder="¿Qué quieres recordar?" maxlength="500" className="flex-1 min-w-[200px]"/>
        <${Input} type="datetime-local" value=${due} onInput=${event => setDue(event.currentTarget.value)} aria-label="Fecha opcional" className="min-w-[180px]"/>
        <${Button} type="submit" variant="primary" icon="plus">Añadir<//>
      </form>

      <${ToggleGroup} type="single" value=${filter} onValueChange=${value => setFilter(value || filter)}>
        ${FILTERS.map(([id, label]) => html`<${ToggleGroupItem} key=${id} value=${id}>${label}<//>`)}
      <//>

      <${Card} size="sm">
        <${CardContent} className="au-card-content-edge flex flex-col">
          ${visible.map(item => html`
            <${Item} key=${item.id}>
              <${Button} variant="ghost" size="sm" iconOnly active=${item.done} icon=${item.done ? 'check' : 'clock'} title=${item.done ? 'Reabrir' : 'Completar'} onClick=${() => mutate(() => updateReminder(item.id, { done: !item.done }))} />
              <${ItemContent}>
                <${ItemTitle}>${item.text}<//>
                <${ItemDescription}>${dueLabel(item.due_at)}<//>
              <//>
              <${ItemActions}>
                <${Button} variant="ghost" size="sm" iconOnly icon="trash" title="Eliminar" onClick=${() => mutate(() => removeReminder(item.id))} />
              <//>
            <//>
          `)}
          ${!visible.length && html`
            <${Empty}>
              <${EmptyHeader}>
                <${EmptyMedia} icon="bell" />
                <${EmptyTitle}>Nada pendiente aquí<//>
                <${EmptyDescription}>Escribe arriba lo que quieras recordar.<//>
              <//>
            <//>
          `}
        <//>
      <//>
    </div>
  `;
}
