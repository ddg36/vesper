// Native response components. The model only provides validated data,
// never executable HTML/JS. All interactions are local to one chat message.
import { h } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import type { NativePage, PageAction, PageNode } from './spec.ts';
import './visual-page.css';

type Run = (action: PageAction) => void;
function ActionButton({ node, run }: { node: PageNode; run: Run }) {
  if (!node.action) return null;
  return <Button size="sm" variant={node.variant === 'primary' ? 'primary' : node.variant === 'ghost' ? 'ghost' : 'outline'}
    className={'vesper-native-action is-' + (node.variant ?? 'secondary')}
    onClick={() => run(node.action!)}>{node.label}</Button>;
}
function Navigation({ node, run }: { node: PageNode; run: Run }) {
  return <nav className="vesper-native-nav" aria-label="Page navigation">
    <span className="vesper-native-brand"><Icon name="spark" size={19}/>{node.brand}</span>
    <div className="vesper-native-links">{node.links?.map((link, i) =>
      <button type="button" key={i} onClick={() => run({ type: 'anchor', target: link.target })}>{link.label}</button>)}</div>
    {node.actions?.map((item, i) => <ActionButton key={i} node={item} run={run}/>)}
  </nav>;
}
function VisualTabs({ node, run }: { node: PageNode; run: Run }) {
  const [active, setActive] = useState(0);
  return <section className="vesper-native-tabs">
    {node.title && <h3>{node.title}</h3>}
    <div className="vesper-native-tabbar" role="tablist" aria-label={node.title || 'Page tabs'}>
      {node.tabs?.map((tab, i) => <button type="button" role="tab" key={i} aria-selected={i === active}
        className={i === active ? 'is-active' : ''} onClick={() => setActive(i)}>{tab.label}</button>)}
    </div>
    <div role="tabpanel" aria-label={node.tabs?.[active]?.label} className="vesper-native-tabcontent">
      {node.tabs?.[active]?.children.map((child, i) => <VisualNode key={i} node={child} run={run}/>)}
    </div>
  </section>;
}
function VisualNode({ node, run }: { node: PageNode; run: Run }) {
  const anchor = node.id ? { 'data-native-page-id': node.id } : {};
  switch (node.type) {
    case 'nav': return <Navigation node={node} run={run}/>;
    case 'hero': return <header {...anchor} className={'vesper-native-hero' + (node.aside?.length ? ' has-aside' : '')}>
      <Stack gap={3} className="vesper-native-hero-copy">
        {node.eyebrow && <div className="vesper-native-eyebrow">{node.eyebrow}</div>}
        <h2>{node.title}{node.accent && <span className="vesper-native-hero-accent"> {node.accent}</span>}</h2>
        {node.description && <p>{node.description}</p>}
        {!!node.actions?.length && <Row wrap gap={2} className="vesper-native-actions">
          {node.actions.map((action, i) => <ActionButton node={action} run={run} key={i}/>)}
        </Row>}
      </Stack>
      {!!node.aside?.length && <div className="vesper-native-hero-aside">
        {node.aside.map((item, i) => <VisualNode key={i} node={item} run={run}/>)}
      </div>}
    </header>;
    case 'section': return <section {...anchor} className="vesper-native-section">
      {node.eyebrow && <div className="vesper-native-eyebrow">{node.eyebrow}</div>}
      {node.title && <h2>{node.title}</h2>}
      {node.description && <p className="vesper-native-intro">{node.description}</p>}
      <div className="vesper-native-section-content">{node.children?.map((item, i) => <VisualNode node={item} run={run} key={i}/>)}</div>
    </section>;
    case 'card': return <article {...anchor} className="vesper-native-card">
      {node.icon && <span className="vesper-native-card-icon"><Icon name={node.icon} size={19}/></span>}
      {node.eyebrow && <div className="vesper-native-eyebrow">{node.eyebrow}</div>}
      {node.title && <h3>{node.title}</h3>}
      {node.description && <p>{node.description}</p>}
      {node.children?.map((item, i) => <VisualNode node={item} run={run} key={i}/>)}
    </article>;
    case 'grid': return <div {...anchor} className={'vesper-native-grid is-cols-' + (node.columns ?? 2)}>
      {node.children?.map((item, i) => <VisualNode node={item} run={run} key={i}/>)}
    </div>;
    case 'row': return <Row {...anchor} wrap gap={2} className="vesper-native-row">
      {node.children?.map((item, i) => <VisualNode node={item} run={run} key={i}/>)}
    </Row>;
    case 'text': return <div className={'vesper-native-text is-' + (node.variant ?? 'body')} style={{ textAlign: node.align ?? 'left' }}>{node.text}</div>;
    case 'badge': return <span className="vesper-native-badge">{node.icon && <Icon name={node.icon} size={14}/>} {node.text}</span>;
    case 'button': return <ActionButton node={node} run={run}/>;
    case 'stat': return <div className="vesper-native-stat"><strong>{node.value}</strong><span>{node.label}</span>{node.note && <small>{node.note}</small>}</div>;
    case 'tabs': return <VisualTabs node={node} run={run}/>;
    case 'faq': return <section className="vesper-native-faq">
      {node.title && <h3>{node.title}</h3>}
      {node.items?.map((item, i) => <details key={i}>
        <summary>{item.question}</summary><p>{item.answer}</p>
      </details>)}
    </section>;
    case 'code': return <CodeView lang={node.lang ?? 'text'} text={node.text ?? ''}/>;
    case 'divider': return <hr className="vesper-native-divider"/>;
  }
}

export function NativeVisualPage({ document }: { document: NativePage }) {
  const root = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState('');
  const run: Run = action => {
    if (action.type === 'anchor') {
      const destination = root.current?.querySelector('[data-native-page-id="' + action.target + '"]');
      destination?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (action.type === 'copy') {
      if (!navigator.clipboard?.writeText) { setNotice('Clipboard unavailable'); return; }
      navigator.clipboard.writeText(action.value).then(() => setNotice('Copied to clipboard'), () => setNotice('Could not copy'));
    } else if (action.type === 'link') {
      window.open(action.url, '_blank', 'noopener,noreferrer');
    }
  };
  return <article ref={root} className={'vesper-native-page theme-' + document.theme} aria-label={document.title || 'Interactive visual response'}>
    {document.title && <span className="vesper-native-sr-title">{document.title}</span>}
    {document.description && <p className="vesper-native-description">{document.description}</p>}
    {document.components.map((node, i) => <VisualNode key={i} node={node} run={run}/>)}
    <div className="vesper-native-notice" role="status" aria-live="polite">{notice}</div>
  </article>;
}
