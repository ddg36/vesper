const { html } = globalThis;
const { useState } = globalThis.preactHooks;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

const DIAS = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];
const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function sameDay(a, b) {
  return !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

// Lu=0 ... Do=6 (semana empieza lunes, no domingo)
function startWeekday(date) {
  return (date.getDay() + 6) % 7;
}

function buildWeeks(viewDate) {
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const lead = startWeekday(first);
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(new Date(year, month, i - lead + 1));
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
  while (cells.length % 7 !== 0) cells.push(new Date(year, month, daysInMonth + (cells.length - lead - daysInMonth) + 1));
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function Calendar({ value, onChange, disabled, className = '' }) {
  const today = new Date();
  const [viewDate, setViewDate] = useState(new Date((value || today).getFullYear(), (value || today).getMonth(), 1));
  const weeks = buildWeeks(viewDate);
  const month = viewDate.getMonth();

  const goto = (delta) => setViewDate(d => new Date(d.getFullYear(), d.getMonth() + delta, 1));

  return html`
    <div class=${['au-calendar', className].filter(Boolean).join(' ')}>
      <div class="au-calendar-header">
        <button type="button" class="au-calendar-nav" onClick=${() => goto(-1)} title="Mes anterior" aria-label="Mes anterior">
          <${Icon} name="chevronLeft" size=${16} />
        </button>
        <span class="au-calendar-title">${MESES[month]} ${viewDate.getFullYear()}</span>
        <button type="button" class="au-calendar-nav" onClick=${() => goto(1)} title="Mes siguiente" aria-label="Mes siguiente">
          <${Icon} name="chevronRight" size=${16} />
        </button>
      </div>
      <div class="au-calendar-weekdays">
        ${DIAS.map(d => html`<span key=${d} class="au-calendar-weekday">${d}</span>`)}
      </div>
      <div class="au-calendar-grid">
        ${weeks.map((week, wi) => html`
          <div class="au-calendar-week" key=${wi}>
            ${week.map(day => {
              const outside = day.getMonth() !== month;
              const isToday = sameDay(day, today);
              const isSelected = sameDay(day, value);
              const cls = [
                'au-calendar-day',
                outside && 'au-calendar-day-outside',
                isToday && 'au-calendar-day-today',
                isSelected && 'au-calendar-day-selected',
              ].filter(Boolean).join(' ');
              return html`
                <button
                  key=${day.toISOString()}
                  type="button"
                  class=${cls}
                  disabled=${disabled}
                  onClick=${() => onChange && onChange(day)}
                >${day.getDate()}</button>
              `;
            })}
          </div>
        `)}
      </div>
    </div>
  `;
}


export function Demo() {
  const [fecha, setFecha] = useState(new Date());
  return html`
    <div class="flex flex-col gap-3">
      <${Calendar} value=${fecha} onChange=${setFecha} />
      <p style="color:var(--aurora-text-dim);font-size:12.5px;margin:0;">
        Seleccionado: <strong style="color:var(--aurora-accent)">${fecha.toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })}</strong>
      </p>
    </div>
  `;
}
