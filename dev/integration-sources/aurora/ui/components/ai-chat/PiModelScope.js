import { Button, Chip, AutoFitChips, Input, Icon } from '../index.js';
import { matchesPiKey } from '../../modules/ai-chat/scripts/chat/pi-keybindings.js';
const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;

export function PiModelScope({ data, bindings, onSave }) {
  const [selected, setSelected] = useState([]);
  const [thinking, setThinking] = useState({});
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(null);
  useEffect(() => { setSelected(data.selected || []); setThinking({}); }, [data]);
  const models = data.models || [];
  const visible = [...models].sort((a, b) => {
    const x = selected.indexOf(a.reference), y = selected.indexOf(b.reference);
    return (x < 0 ? Infinity : x) - (y < 0 ? Infinity : y);
  }).filter(m => `${m.name} ${m.provider} ${m.modelId}`.toLowerCase().includes(query.toLowerCase()));
  const toggle = reference => setSelected(value => value.includes(reference) ? value.filter(id => id !== reference) : [...value, reference]);
  const move = (reference, offset) => setSelected(value => {
    const index = value.indexOf(reference), next = index + offset;
    if (index < 0 || next < 0 || next >= value.length) return value;
    const result = [...value]; [result[index], result[next]] = [result[next], result[index]]; return result;
  });
  const toggleProvider = provider => {
    const refs = models.filter(m => m.provider === provider).map(m => m.reference);
    setSelected(value => refs.every(id => value.includes(id)) ? value.filter(id => !refs.includes(id)) : [...new Set([...value, ...refs])]);
  };
  const save = () => {
    // Keep unmatched native patterns when changing available models.
    const unmatched = (data.diagnostics || []).filter(d => d.code === 'no-match').map(d => d.pattern);
    const all = models.length > 0 && models.every(m => selected.includes(m.reference)) && !unmatched.length;
    const overrides = models.filter(m => Object.hasOwn(thinking, m.reference)).map(m => ({ provider: m.provider, modelId: m.modelId, level: thinking[m.reference] }));
    onSave('save ' + JSON.stringify({ patterns: all ? null : [...selected, ...unmatched], thinking: overrides }));
  };
  const onKeyDown = e => {
    const match = id => matchesPiKey(e, bindings?.[id]);
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (match('app.models.save')) { stop(); save(); }
    else if (match('app.models.enableAll')) { stop(); setSelected(models.map(m => m.reference)); }
    else if (match('app.models.clearAll')) { stop(); setSelected([]); }
    else if (match('app.models.toggleProvider') && focused) { stop(); toggleProvider(models.find(m => m.reference === focused).provider); }
    else if (match('app.models.reorderUp') && focused) { stop(); move(focused, -1); }
    else if (match('app.models.reorderDown') && focused) { stop(); move(focused, 1); }
  };
  return html`<div class="" onKeyDown=${onKeyDown}>
    <${Input} value=${query} onInput=${e => setQuery(e.target.value)} placeholder="Buscar modelo o proveedor" />
    <${AutoFitChips}>
      <${Chip} onClick=${() => setSelected(models.map(m => m.reference))}>Activar todos<//>
      <${Chip} onClick=${() => setSelected([])}>Vaciar selección<//>
      ${data.legacySelected?.length > 0 && html`<${Chip} onClick=${() => setSelected(data.legacySelected)}>Cargar favoritos anteriores de Aurora<//>`}
      ${[...new Set(models.map(m => m.provider))].map(provider => html`<${Chip} onClick=${() => toggleProvider(provider)}>${provider}<//>`)}
    <//>
    <div class="">${selected.length} seleccionados · Los cambios se aplican al guardar.</div>
    ${!selected.length && html`<div class="">Una selección vacía permite ciclar entre todos los modelos en Pi.</div>`}
    <div class="">
      ${visible.map(m => html`<div key=${m.reference}>
        <div class="">
        <button type="button" class=${'comando-overlay-item' + (selected.includes(m.reference) ? ' comando-overlay-item--actual' : '')}
          aria-pressed=${selected.includes(m.reference)} onFocus=${() => setFocused(m.reference)} onClick=${() => toggle(m.reference)}>
          <span class=""><${Icon} name=${selected.includes(m.reference) ? 'check' : 'plus'} size=${13}/></span>
          <span class="">${m.id}</span>
          <span class="">${selected.includes(m.reference) ? selected.indexOf(m.reference) + 1 : ''}</span>
        </button>
        <${Button} icon="arrowUp" iconOnly size="sm" disabled=${selected.indexOf(m.reference) <= 0} title=${'Subir ' + m.name} onClick=${() => move(m.reference, -1)} />
        <${Button} icon="arrowDown" iconOnly size="sm" disabled=${!selected.includes(m.reference) || selected.indexOf(m.reference) === selected.length - 1} title=${'Bajar ' + m.name} onClick=${() => move(m.reference, 1)} />
        </div>
        <${AutoFitChips}>
          <${Chip} active=${(Object.hasOwn(thinking, m.reference) ? thinking[m.reference] : m.thinking) == null}
            onClick=${() => setThinking(v => ({ ...v, [m.reference]: null }))}>Heredar razonamiento<//>
          ${m.levels.map(level => html`<${Chip} active=${(Object.hasOwn(thinking, m.reference) ? thinking[m.reference] : m.thinking) === level}
            onClick=${() => setThinking(v => ({ ...v, [m.reference]: level }))}>${level}<//>`)}
        <//>
      </div>`)}
    </div>
    ${(data.diagnostics || []).map(d => html`<div class="">${d.message}</div>`)}
    <${Button} size="sm" onClick=${save}>Guardar en Pi<//>
  </div>`;
}
