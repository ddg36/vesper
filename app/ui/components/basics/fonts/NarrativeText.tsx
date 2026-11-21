import { h } from 'preact';
import './fonts.css';
import './NarrativeText.css';

type Variant = 'body' | 'body-lg' | 'body-sm' | 'caption' | 'quote';

interface Props {
 children: any;
 variant?: Variant;
 className?: string;
}

// parser: normal=blanquito, *cursiva*=dim, **bold**=vesper accent
function parseNarrative(text: string) {
 const parts: any[] = [];
 let i = 0, key = 0, buf = '';
 const flush = () => { if(buf){ parts.push(buf); buf=''; } };
 while (i < text.length) {
 if (text.slice(i,i+3)==='***'){
 const end = text.indexOf('***', i+3);
 if (end!==-1){ flush(); parts.push(<span key={key++} class="narr-em-action">{text.slice(i+3,end)}</span>); i=end+3; continue; }
 }
 if (text.slice(i,i+2)==='**'){
 const end = text.indexOf('**', i+2);
 if (end!==-1){ flush(); parts.push(<strong key={key++} class="narr-em">{text.slice(i+2,end)}</strong>); i=end+2; continue; }
 }
 if (text[i]==='*'){
 const end = text.indexOf('*', i+1);
 if (end!==-1 && text[i+1]!=='*' && text[end-1]!=='*'){ 
 flush(); parts.push(<em key={key++} class="narr-action">{text.slice(i+1,end)}</em>); i=end+1; continue; 
 }
 }
 if (text[i]=='"'){
 const end = text.indexOf('"', i+1);
 if (end!==-1){ flush(); parts.push(<span key={key++} class="narr-dialog">"{text.slice(i+1,end)}"</span>); i=end+1; continue; }
 }
 buf+=text[i]; i++;
 }
 flush();
 return parts;
}

/**
 * NarrativeText - Texto narrativo que reutiliza el sistema de tipografia de Vesper.
 * normal = blanquito var(--vesper-text-dynamic)
 * *cursiva* = var(--vesper-text-dynamic-italic) un poco mas oscuro
 * **bold** = var(--vesper-text-dynamic-bold) solo este lleva color vesper
 */
export function NarrativeText({ children, variant = 'body', className = '' }: Props) {
 const content = typeof children === 'string'? parseNarrative(children) : children;
 return (
 <p class={['vesper-narrative', `is-${variant}`, className].filter(Boolean).join(' ')}>
 {content}
 </p>
 );
}
