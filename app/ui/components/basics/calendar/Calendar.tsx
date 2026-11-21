import { h } from 'preact';
import { useState } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './calendar.css';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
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

  return <div class={['vesper-calendar', className].filter(Boolean).join(' ')}>
      <div class="vesper-calendar-header">
        <button type="button" class="vesper-calendar-nav" onClick={() => goto(-1)} title="Previous month" aria-label="Previous month">
          <Icon name="chevronLeft" size={16}  />
        </button>
        <span class="vesper-calendar-title">{MONTHS[month]} {viewDate.getFullYear()}</span>
        <button type="button" class="vesper-calendar-nav" onClick={() => goto(1)} title="Next month" aria-label="Next month">
          <Icon name="chevronRight" size={16}  />
        </button>
      </div>
      <div class="vesper-calendar-weekdays">
        {WEEKDAYS.map(d => <span key={d} class="vesper-calendar-weekday">{d}</span>)}
      </div>
      <div class="vesper-calendar-grid">
        {weeks.map((week, wi) => <div class="vesper-calendar-week" key={wi}>
            {week.map(day => {
              const outside = day.getMonth() !== month;
              const isToday = sameDay(day, today);
              const isSelected = sameDay(day, value);
              const cls = [
                'vesper-calendar-day',
                outside && 'vesper-calendar-day-outside',
                isToday && 'vesper-calendar-day-today',
                isSelected && 'vesper-calendar-day-selected',
              ].filter(Boolean).join(' ');
              return (
                <button
                  key={day.toISOString()}
                  type="button"
                  class={cls}
                  disabled={disabled}
                  onClick={() => onChange && onChange(day)}
                >{day.getDate()}</button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  ;
}
