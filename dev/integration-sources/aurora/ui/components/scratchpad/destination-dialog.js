import { Toast } from '../shared/toast.js';

function escapeText(value = '') {
  return String(value || '').trim();
}

function defaultTitle(prefix = 'Nueva nota') {
  const now = new Date();
  const stamp = now.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
  return `${prefix} · ${stamp}`;
}

function showDestinationDialog({ pages = [], title = 'Enviar a Scratchpad', newTitle = '' } = {}) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.class='';

    const card = document.createElement('section');
    card.class='';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', title);

    const head = document.createElement('div');
    head.class='';

    const heading = document.createElement('div');
    heading.innerHTML = `<strong>${title}</strong><span>Elegí dónde guardar estos bloques.</span>`;

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.class='';
    closeButton.textContent = '×';
    closeButton.title = 'Cancelar';
    head.append(heading, closeButton);

    const newSection = document.createElement('div');
    newSection.class='';

    const label = document.createElement('label');
    label.textContent = 'Nueva nota';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = newTitle || defaultTitle();
    input.placeholder = 'Título de la nueva nota';
    input.maxLength = 200;
    label.append(input);

    const createButton = document.createElement('button');
    createButton.type = 'button';
    createButton.class='';
    createButton.textContent = 'Crear nota nueva';
    newSection.append(label, createButton);

    const divider = document.createElement('div');
    divider.class='';
    divider.textContent = 'o agregar a una existente';

    const list = document.createElement('div');
    list.class='';

    if (!pages.length) {
      const empty = document.createElement('div');
      empty.class='';
      empty.textContent = 'Todavía no hay notas existentes.';
      list.append(empty);
    } else {
      for (const page of pages) {
        const button = document.createElement('button');
        button.type = 'button';
        button.class='';
        button.dataset.pageId = page.id;

        const pageTitle = document.createElement('strong');
        pageTitle.textContent = page.title || 'Untitled';
        const meta = document.createElement('span');
        const blockCount = Array.isArray(page.blocks) ? page.blocks.length : 0;
        meta.textContent = `${blockCount} bloque${blockCount === 1 ? '' : 's'}`;
        button.append(pageTitle, meta);
        button.onclick = () => close({ mode: 'existing', pageId: page.id, pageTitle: page.title || 'Untitled' });
        list.append(button);
      }
    }

    card.append(head, newSection, divider, list);
    overlay.append(card);
    document.body.append(overlay);

    const close = result => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(result);
    };
    const create = () => {
      const value = escapeText(input.value) || defaultTitle();
      close({ mode: 'new', title: value });
    };
    const onKey = event => {
      if (event.key === 'Escape') close(null);
      if (event.key === 'Enter' && document.activeElement === input) create();
    };

    closeButton.onclick = () => close(null);
    createButton.onclick = create;
    overlay.addEventListener('mousedown', event => { if (event.target === overlay) close(null); });
    document.addEventListener('keydown', onKey);
    input.focus();
    input.select();
  });
}

export async function sendMarkdownToScratchpad(input, {
  dialogTitle = 'Enviar a Scratchpad',
  newTitle = '',
  success = null,
} = {}) {
  const text = String(input || '').trim();
  if (!text) return { ok: false, cancelled: false, error: 'texto vacío' };

  const scratchpad = await import('../../modules/scratchpad/scripts/notas.js?v=v44-stale-pageid-guard');
  const doc = await scratchpad.ensureScratchpadDoc();
  const choice = await showDestinationDialog({
    pages: Array.isArray(doc?.pages) ? doc.pages : [],
    title: dialogTitle,
    newTitle,
  });
  if (!choice) return { ok: false, cancelled: true };

  let result;
  if (choice.mode === 'new') {
    const next = scratchpad.importarPaginaMarkdown(text, { title: choice.title });
    const page = next.pages.find(item => item.id === next.activePageId) || next.pages.at(-1);
    result = {
      ok: true,
      mode: 'new',
      pageId: page?.id || next.activePageId,
      pageTitle: page?.title || choice.title,
      added: page?.blocks?.length || 0,
    };
  } else {
    result = await scratchpad.appendScratchpadMarkdown(text, { pageId: choice.pageId });
    result = { ...result, mode: 'existing' };
  }

  if (!result?.ok) throw new Error(result?.error || 'No se pudo guardar en Scratchpad');
  await scratchpad.guardarAhora();

  const message = typeof success === 'function'
    ? success(result)
    : `${result.mode === 'new' ? 'Nueva nota creada' : 'Añadido'} · ${result.pageTitle}`;
  Toast.show(message, 'success');
  return result;
}
