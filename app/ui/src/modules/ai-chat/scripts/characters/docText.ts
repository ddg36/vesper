// The words of a file for the Data Bank, read in the browser: plain text of
// any kind (txt, md, json, yaml, code…), HTML, PDF (pdf.js, loaded only
// then), ePub, Word (.docx) and OpenDocument (.odt). A binary file is refused.
import { zipEntries } from './card.ts';

const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e: string) => {
  const k = e.toLowerCase();
  if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
  if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10));
  return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as Record<string, string>)[k];
});

/** The text of a word-processor XML (Word's w:p / w:tab / w:br, OpenDocument's text:p / text:h / text:tab / text:line-break). */
export function xmlText(xml: string): string {
  return decode(xml
    .replace(/<(w:tab|text:tab)\b[^>]*\/>/g, '\t')
    .replace(/<(w:br|text:line-break)\b[^>]*\/>/g, '\n')
    .replace(/<\/(w:p|text:p|text:h)>/g, '\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n').map(l => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Text that is not text: a NUL in its first bytes. */
export const binary = (bytes: Uint8Array) => bytes.subarray(0, 4096).includes(0);

const ext = (name: string) => name.toLowerCase().split('.').pop() ?? '';

function htmlText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, noscript, template').forEach(n => n.remove());
  doc.querySelectorAll('p, div, li, br, h1, h2, h3, h4, h5, h6, tr, section, article').forEach(n => n.append('\n'));
  return (doc.body?.textContent ?? '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs: any = await import('pdfjs-dist');
  const worker: any = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((it: any) => `${it.str}${it.hasEOL ? '\n' : ''}`).join(''));
  }
  return pages.join('\n\n');
}

async function epubText(bytes: Uint8Array): Promise<string> {
  const files = zipEntries(bytes);
  const read = async (path: string) => new TextDecoder().decode(await files.get(path)!());
  const container = await read('META-INF/container.xml');
  const opfPath = /full-path="([^"]+)"/.exec(container)?.[1];
  if (!opfPath || !files.has(opfPath)) throw new Error('bank.unreadable');
  const opf = new DOMParser().parseFromString(await read(opfPath), 'application/xml');
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const hrefs = new Map([...opf.querySelectorAll('manifest > item')].map(i => [i.getAttribute('id'), i.getAttribute('href')]));
  const order = [...opf.querySelectorAll('spine > itemref')].map(r => hrefs.get(r.getAttribute('idref')));
  const parts: string[] = [];
  for (const href of order) {
    const path = href ? decodeURIComponent(dir + href) : '';
    if (files.has(path)) parts.push(htmlText(await read(path)));
  }
  return parts.join('\n\n');
}

export async function textOfFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  switch (ext(file.name)) {
    case 'pdf': return pdfText(bytes);
    case 'epub': return epubText(bytes);
    case 'docx': {
      const doc = zipEntries(bytes).get('word/document.xml');
      if (!doc) throw new Error('bank.unreadable');
      return xmlText(new TextDecoder().decode(await doc()));
    }
    case 'odt': {
      const doc = zipEntries(bytes).get('content.xml');
      if (!doc) throw new Error('bank.unreadable');
      return xmlText(new TextDecoder().decode(await doc()));
    }
    case 'html': case 'htm': case 'xhtml': return htmlText(new TextDecoder().decode(bytes));
    default:
      if (binary(bytes)) throw new Error('bank.binary');
      return new TextDecoder().decode(bytes);
  }
}

/** What the file picker offers. */
export const BANK_FILES = '.txt,.md,.markdown,.json,.yaml,.yml,.csv,.tsv,.xml,.html,.htm,.pdf,.epub,.docx,.odt,.log,.ini,.toml,.js,.ts,.tsx,.py,.rs,.go,.java,.c,.cpp,.h,.cs,.rb,.php,.sh,.sql,.css,text/*';
