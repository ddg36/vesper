// Export a conversation to PDF: the transcript as drawn, alone in a new
// window with the app's styles, then the browser's own print dialog ("Save as PDF").
export function printTranscript(transcript: Element | null | undefined, title: string) {
  const win = transcript && window.open('', '_blank');
  if (!win) return false;
  const doc = win.document;
  doc.open();
  doc.write('<!doctype html><html><head></head><body></body></html>');
  doc.close();
  doc.documentElement.setAttribute('data-theme-mode', 'day');
  doc.title = title;
  for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) doc.head.appendChild(node.cloneNode(true));
  const fix = doc.createElement('style');
  fix.textContent = `
    html, body { height: auto; overflow: visible; background: #fff; }
    .vesper-chat-transcript { overflow: visible !important; height: auto !important; }
    .vesper-message { break-inside: avoid; animation: none !important; }
    .vesper-message-actions, .vesper-chat-to-bottom, .vesper-spinner-labeled, .vesper-md-caret { display: none !important; }`;
  doc.head.appendChild(fix);
  doc.body.appendChild(doc.importNode(transcript, true));
  // Stylesheets load before the dialog opens, or the PDF comes out unstyled.
  const links = [...doc.head.querySelectorAll('link')].map(l => new Promise(done => { l.addEventListener('load', done); l.addEventListener('error', done); }));
  Promise.race([Promise.all(links), new Promise(done => setTimeout(done, 1500))]).then(() => { win.focus(); win.print(); });
  return true;
}
