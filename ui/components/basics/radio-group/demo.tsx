import { useState } from 'preact/hooks';
import { RadioGroup, RadioGroupItem } from './RadioGroup.tsx';

export function Demo() {
  const [plan, setPlan] = useState('pro');
  const OPTIONS = [
    { value: 'free', label: 'Free', desc: 'The basics, at no cost.' },
    { value: 'pro', label: 'Pro', desc: 'Everything you need day to day.' },
    { value: 'team', label: 'Team', desc: 'For several people working together.' },
  ];

  return <RadioGroup value={plan} onValueChange={setPlan} name="vesper-radio-demo-plan">
      {OPTIONS.map(opt => (
        <label class="vesper-radio-row" key={opt.value}>
          <RadioGroupItem value={opt.value} id={'vesper-radio-demo-' + opt.value}  />
          <span class="vesper-radio-copy">
            <strong>{opt.label}</strong>
            <small>{opt.desc}</small>
          </span>
        </label>
      ))}
    </RadioGroup>
  ;
}
