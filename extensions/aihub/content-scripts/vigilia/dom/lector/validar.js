(() => {
  'use strict';

  // Son pistas léxicas, no la validación. La clave puede aparecer en cualquier
  // orden: JSON no garantiza que `tool` sea la primera propiedad.
  const PISTA_TOOL = /(?:^|[,{]\s*)"tool"\s*:/;
  const PISTA_BATCH = /(?:^|[,{]\s*)"(?:mode|tools|children)"\s*:/;
  const pareceSolicitud = texto => PISTA_TOOL.test(texto) || PISTA_BATCH.test(texto);

  // Límites de batch: controlador único en content-scripts/vigilia/limites.js
  // (VIGILIA_LIMITES), cargado antes que este script por el manifest. El
  // fallback sólo aplica en los tests que cargan validar.js aislado.
  const { BATCH_MIN, BATCH_MAX } = globalThis.VIGILIA_LIMITES || { BATCH_MIN: 2, BATCH_MAX: 64 };

  // Para fusionar tools sueltas sin arriesgar mutaciones en paralelo: solo
  // estas se consideran seguras para ejecutar en 'parallel'. Todo lo demás
  // (edit, write, bash, create, delete, move, etc.) va a 'sequence'.
  const TOOLS_SOLO_LECTURA = new Set([
    'read', 'grep', 'ls', 'find', 'vesper_help',
    'vesper.services.health',
    'vesper.workspace.list', 'vesper.workspace.read', 'vesper.workspace.search',
    'vesper_notes_list', 'vesper_notes_read', 'vesper_notes_describe', 'vesper_notes_locate',
    'view_describe', 'duo_companion_describe',
    'vesper.tabs.list', 'vesper.browser.tabs', 'vesper.browser.read', 'vesper.browser.screenshot',
  ]);

  function objetosBalanceados(texto) {
    const s = String(texto || '');
    const objetos = [];
    let nivel = 0, inicio = -1, enCadena = false, escapado = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (enCadena) {
        if (escapado) { escapado = false; continue; }
        if (c === '\\') { escapado = true; continue; }
        if (c === '"') enCadena = false;
        continue;
      }
      if (c === '"') { enCadena = true; continue; }
      if (c === '{') {
        if (nivel === 0) inicio = i;
        nivel++;
      } else if (c === '}' && nivel > 0) {
        nivel--;
        if (nivel === 0 && inicio >= 0) {
          objetos.push({ bruto: s.slice(inicio, i + 1), inicio, fin: i });
          inicio = -1;
        }
      }
    }
    return objetos;
  }

  function recortarDesdeElFinal(texto) {
    const objetos = objetosBalanceados(texto);
    for (let i = objetos.length - 1; i >= 0; i--) {
      if (pareceSolicitud(objetos[i].bruto)) return objetos[i].bruto;
    }
    return null;
  }

  const PATRON_RESULTADO_TOOL = /^\s*(?:\[tool\s*:[^\]\n]+?\s+(?:OK|ERROR)(?:\s*[^\]]*)?\]|\[tool-request\s+ERROR\])/i;

  function esResultadoTool(texto) {
    const s = String(texto || '').trim();
    if (!s) return false;
    // Estos textos son recibos/errores emitidos por Vesper o por el relay, no
    // llamadas del modelo. Aunque su contenido mencione JSON o una tool, nunca
    // pueden convertirse en una nueva solicitud.
    return PATRON_RESULTADO_TOOL.test(s);
  }

  const PATRONES_JSON_INFORMATIVO = Object.freeze([
    /(?:no tengo|no dispongo|no puedo|cannot|can't|not able|not available)[\s\S]{0,280}(?:herramienta|tool|namespace|llamada|call)/i,
    /(?:no (?:es|sería|seria|puede)\s+(?:ejecutad|invocable|invoke)|would not be executed|not a (?:real )?(?:tool|call))/i,
    /(?:si tu extensión|si tu extension|if your extension|if vesper)[\s\S]{0,260}(?:bloque|block|json)[\s\S]{0,260}(?:chat|intercept|emit)/i,
    /(?:sólo recibí|solo recibi|only received)[\s\S]{0,260}(?:mensaje|message)[\s\S]{0,180}(?:informativ|informational)/i,
  ]);

  function contextoSinJsonCitado(texto) {
    const s = String(texto || '');
    const rangos = [];
    const bloque = /(?:^|\n)[ \t]{0,3}```[\s\S]*?\n[ \t]{0,3}```/g;
    let match;
    while ((match = bloque.exec(s))) rangos.push([match.index, match.index + match[0].length]);
    const objetos = objetosBalanceados(s);
    for (const objeto of objetos) rangos.push([objeto.inicio, objeto.fin + 1]);
    if (!rangos.length) return s.replace(/\s+/g, ' ').trim();
    rangos.sort((a, b) => b[0] - a[0]);
    let salida = s;
    for (const [inicio, fin] of rangos) salida = salida.slice(0, inicio) + ' [JSON_CITADO] ' + salida.slice(fin);
    return salida.replace(/\s+/g, ' ').trim();
  }

  // Contraseñal: si el modelo le pide EXPLÍCITAMENTE al lector que copie/pegue o
  // ejecute el bloque, no está citando un ejemplo muerto — está entregando la
  // llamada real, sólo confundido sobre quién la corre (típico de DeepSeek:
  // "Yo no lo ejecuto, pero tú sí. Cópialo y pégalo en Vesper. ¡Pruébalo!").
  const PIDE_EJECUTAR_EL_BLOQUE = /(?:c[óo]pia(?:lo|r)?\b|p[ée]ga(?:lo|r)?\b|copia y pega|copy and paste|paste (?:it|this|the)|run (?:it|this|the)|pru[ée]balo\b|ejec[úu]ta(?:lo)?\b)/i;

  function esJsonInformativoCitado(texto) {
    const contexto = contextoSinJsonCitado(texto);
    if (!PATRONES_JSON_INFORMATIVO.some(patron => patron.test(contexto))) return false;
    return !PIDE_EJECUTAR_EL_BLOQUE.test(contexto);
  }

  function parsearEstricto(bruto) {
    const duplicada = clavesDuplicadas(bruto);
    if (duplicada) throw new SyntaxError(`duplicate key: "${duplicada}"`);

    return JSON.parse(bruto, (clave, v) => {
      if (typeof v === 'number' && !Number.isFinite(v)) {
        throw new SyntaxError('non-finite number (NaN or Infinity)');
      }
      return v;
    });
  }

  function clavesDuplicadas(bruto) {
    const s = String(bruto || '');
    const porNivel = [new Set()];
    let nivel = 0, enCadena = false, escapado = false, inicioCadena = -1;

    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (escapado) { escapado = false; continue; }
      if (c === '\\') { escapado = true; continue; }

      if (enCadena) {
        if (c !== '"') continue;
        enCadena = false;
        const resto = s.slice(i + 1);
        const dosPuntos = /^\s*:/.test(resto);
        if (dosPuntos) {
          const clave = s.slice(inicioCadena + 1, i);
          if (porNivel[nivel].has(clave)) return clave;
          porNivel[nivel].add(clave);
        }
        continue;
      }

      if (c === '"') { enCadena = true; inicioCadena = i; continue; }
      if (c === '{') { nivel++; porNivel[nivel] = new Set(); continue; }
      if (c === '}') { nivel = Math.max(0, nivel - 1); continue; }
    }
    return null;
  }

  function validarLlamada(valor, ruta = 'tool', { permitirId = false } = {}) {
    if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
      return `${ruta} must be an object`;
    }
    if (Object.prototype.hasOwnProperty.call(valor, 'arguments')
        && Object.prototype.hasOwnProperty.call(valor, 'args')) {
      return `${ruta} contains both "args" and "arguments"; keep only "args"`;
    }
    valor = normalizarLlamadaAlias(valor);
    const permitidas = permitirId ? ['id', 'tool', 'args'] : ['tool', 'args'];
    const extra = Object.keys(valor).filter(k => !permitidas.includes(k));
    if (extra.length) return `${ruta} keys not allowed: ${extra.join(', ')}`;
    if (permitirId && valor.id !== undefined) {
      if (typeof valor.id !== 'string' || !valor.id.trim()) {
        return `${ruta}.id must be a non-empty string`;
      }
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(valor.id.trim())) {
        return `${ruta}.id must use only letters, numbers, dot, underscore or dash (max 64)`;
      }
    }
    if (typeof valor.tool !== 'string' || !valor.tool.trim()) {
      return `${ruta}.tool must be a non-empty string`;
    }
    if (!Object.prototype.hasOwnProperty.call(valor, 'args')) {
      return `${ruta}.args is required and must be an object`;
    }
    if (permitirId && valor.tool.trim() === 'multi_tool') {
      return `${ruta}.tool cannot be multi_tool inside a batch`;
    }
    if (typeof valor.args !== 'object' || valor.args === null || Array.isArray(valor.args)) {
      return `${ruta}.args must be an object`;
    }
    return null;
  }

  function normalizarLlamadaAlias(valor) {
    if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return valor;
    const tieneArguments = Object.prototype.hasOwnProperty.call(valor, 'arguments');
    const tieneArgs = Object.prototype.hasOwnProperty.call(valor, 'args');
    if (!tieneArguments) return valor;
    if (tieneArgs) return { ...valor, __vesperAliasError: 'both_args_and_arguments' };
    const { arguments: args, ...rest } = valor;
    return { ...rest, args };
  }

  // Quita comas finales únicamente fuera de cadenas. Es una reparación
  // semánticamente neutra: no cambia ningún valor ni toca comandos con comas.
  function quitarComasFinales(texto) {
    const s = String(texto || '');
    let out = '', enCadena = false, escapado = false;
    for (let i = 0; i < s.length; i += 1) {
      const c = s[i];
      if (enCadena) {
        out += c;
        if (escapado) escapado = false;
        else if (c === '\\') escapado = true;
        else if (c === '"') enCadena = false;
        continue;
      }
      if (c === '"') { enCadena = true; out += c; continue; }
      if (c === ',') {
        let j = i + 1;
        while (j < s.length && /\s/.test(s[j])) j += 1;
        if (s[j] === '}' || s[j] === ']') continue;
      }
      out += c;
    }
    return out;
  }

  // JSON no permite caracteres de control crudos (U+0000–U+001F) dentro de un
  // string: LF, CR, TAB, backspace, etc. deben ir escapados. Los modelos
  // —sobre todo los chicos— escriben el código "como lo ven" y meten el byte
  // real en vez del escape. Convertir cada control crudo a su escape JSON
  // equivalente DENTRO de un string es semánticamente neutro (mismo valor) y
  // NO adivina contenido, a diferencia de escapar comillas: por eso es una
  // reparación admisible. Fuera de un string no se toca nada: ahí un control
  // crudo (salto, tab) es whitespace válido. Newlines (LF, CR, CRLF) se
  // normalizan a \n —un comando multilínea casi siempre viene con CRLF de
  // copy-paste y bash espera LF—; el resto usa su escape estándar (\t \b \f)
  // o \uXXXX para los que no tienen forma corta.
  function escaparControlEnCadenas(texto) {
    const s = String(texto || '');
    let out = '', enCadena = false, escapado = false;
    for (let i = 0; i < s.length; i += 1) {
      const c = s[i];
      if (escapado) { out += c; escapado = false; continue; }
      if (enCadena) {
        if (c === '\\') { out += c; escapado = true; continue; }
        if (c === '"') { out += c; enCadena = false; continue; }
        const code = c.charCodeAt(0);
        if (code < 0x20) {
          if (c === '\n') { out += '\\n'; continue; }
          if (c === '\r') {
            if (s[i + 1] === '\n') i += 1;
            out += '\\n';
            continue;
          }
          if (c === '\t') { out += '\\t'; continue; }
          if (c === '\b') { out += '\\b'; continue; }
          if (c === '\f') { out += '\\f'; continue; }
          out += '\\u' + code.toString(16).padStart(4, '0');
          continue;
        }
        out += c;
        continue;
      }
      if (c === '"') { enCadena = true; out += c; continue; }
      out += c;
    }
    return out;
  }

  // Cascada de reparaciones semánticamente neutras sobre un bruto que no
  // parsea estricto: ninguna adivina contenido ni altera valores, sólo
  // reescriben delimitadores (comas finales) o convierten un control crudo a
  // su escape equivalente (mismo valor). Devuelve { valor, comas, saltos } o
  // null si ningún intento parsea. Usada por validarBase y por el recolector
  // de bloques para fusionar: si sólo se aplicara en uno, un bloque con
  // controles crudos se descartaría del lote y el resto se ejecutaría como
  // subset en silencio.
  function intentarReparacionesNeutras(bruto) {
    const sinComas = quitarComasFinales(bruto);
    const sinControles = escaparControlEnCadenas(bruto);
    const sinComasNiControles = escaparControlEnCadenas(sinComas);
    const intentos = [];
    if (sinComas !== bruto) intentos.push({ texto: sinComas, comas: true, controles: false });
    if (sinControles !== bruto) intentos.push({ texto: sinControles, comas: false, controles: true });
    if (sinComasNiControles !== bruto
        && sinComasNiControles !== sinComas
        && sinComasNiControles !== sinControles) {
      intentos.push({ texto: sinComasNiControles, comas: true, controles: true });
    }
    for (const intento of intentos) {
      try {
        return { valor: parsearEstricto(intento.texto), comas: intento.comas, controles: intento.controles, texto: intento.texto };
      } catch (_) { /* siguiente intento */ }
    }
    return null;
  }

  // Verificador de sintaxis: cuando JSON.parse falla y ninguna reparación neutra
  // lo salva, V8 da una posición pero un mensaje críptico ("Bad control character
  // in string literal at position 46"). Acá se clasifica el error y se nombra en
  // lenguaje llano QUÉ está mal y CÓMO evitarlo, para que el modelo —sobre todo
  // uno chico— corrija la causa y no reincida. Devuelve un sufijo ('') si no hay
  // nada útil que agregar al mensaje crudo de V8.
  function diagnosticarSintaxis(bruto, error) {
    const s = String(bruto || '');
    const msg = String(error?.message || '');
    const posMatch = msg.match(/position (\d+)/);
    const pos = posMatch ? Number(posMatch[1]) : -1;

    if (/Bad control character/i.test(msg) && pos >= 0 && pos < s.length) {
      const code = s.charCodeAt(pos);
      const hex = code.toString(16).toUpperCase().padStart(4, '0');
      const nombre = code === 0x09 ? 'TAB'
        : code === 0x0a ? 'line feed (LF)'
        : code === 0x0d ? 'carriage return (CR)'
        : code === 0x08 ? 'backspace'
        : code === 0x0c ? 'form feed'
        : `control character U+${hex}`;
      return ` A raw ${nombre} (U+${hex}) appears inside a string at position ${pos}; JSON does not allow unescaped control characters inside strings. Escape it (line break, tab, etc.) and re-emit.`;
    }

    if (/Unterminated string/i.test(msg)) {
      return ' A string value never closes — the request arrived cut off mid-value. Re-emit the complete original call from the beginning; do not append only a quote.';
    }

    if (/Unexpected end of JSON input/i.test(msg)) {
      return ' The JSON ends before the structure closes. Re-emit the complete call with every brace and bracket balanced.';
    }

    return '';
  }

  function normalizarBatchAlias(valor) {
    if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return valor;
    // Compatibilidad con el envelope que algunos proveedores emiten:
    // { tool: 'multi_tool', args: { mode, children|tools } }.
    if (valor.tool === 'multi_tool' && valor.args && typeof valor.args === 'object'
        && !Array.isArray(valor.args)) {
      const { mode, tools, children } = valor.args;
      const hijos = Array.isArray(tools) ? tools : children;
      if (Array.isArray(hijos)) return { mode, tools: hijos };
    }
    if (Object.prototype.hasOwnProperty.call(valor, 'tools')
        || !Object.prototype.hasOwnProperty.call(valor, 'children')) return valor;
    const { children, ...rest } = valor;
    return { ...rest, tools: children };
  }

  function validarSobre(valor) {
    if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
      return 'the tool must be an object';
    }

    if (Object.prototype.hasOwnProperty.call(valor, 'tools')) {
      const extra = Object.keys(valor).filter(k => k !== 'mode' && k !== 'tools');
      if (extra.length) return `batch keys not allowed: ${extra.join(', ')}`;
      if (!['parallel', 'sequence'].includes(valor.mode)) {
        return 'batch "mode" must be "parallel" or "sequence"';
      }
      if (!Array.isArray(valor.tools)) return 'batch "tools" must be an array';
      if (valor.tools.length < BATCH_MIN) {
        return `batch "tools" must contain at least ${BATCH_MIN} tools`;
      }
      if (valor.tools.length > BATCH_MAX) {
        return `batch "tools" must contain at most ${BATCH_MAX} tools`;
      }
      const ids = new Set();
      for (let i = 0; i < valor.tools.length; i++) {
        const problema = validarLlamada(valor.tools[i], `tools[${i}]`, { permitirId: true });
        if (problema) return problema;
        const id = String(valor.tools[i].id || '').trim();
        if (id && ids.has(id)) return `duplicate batch tool id: "${id}"`;
        if (id) ids.add(id);
      }
      return null;
    }

    if (!Object.prototype.hasOwnProperty.call(valor, 'tool')) {
      return 'top-level call requires "tool" and "args"';
    }
    return validarLlamada(valor, 'tool', { permitirId: true });
  }

  // Repara exclusivamente delimitadores estructurales. Nunca añade comillas,
  // texto ni valores: si una cadena quedó abierta, se rechaza. Además del
  // cierre al final cubre el fallo frecuente de batches generado por LLMs:
  // cerrar `args` y empezar el siguiente hijo sin cerrar antes el hijo actual.
  // El candidato sólo se acepta si JSON.parse estricto + validarSobre pasan.
  function repararCierresDeterministas(texto) {
    // Escapar controles crudos dentro de strings es neutro (mismo valor) y va
    // PRIMERO: si el JSON tiene saltos o tabs crudos, el walk de estructura
    // los ve como texto y no llega a contar bien los cierres. Escaparlos no
    // cambia ningún valor, sólo permite analizar la estructura real.
    const s = escaparControlEnCadenas(String(texto || '').trim());
    if (!s.startsWith('{') || !pareceSolicitud(s)) return null;
    let out = '', enCadena = false, escapado = false;
    const pila = [];
    const insertados = [];

    for (let i = 0; i < s.length; i += 1) {
      const c = s[i];
      if (enCadena) {
        out += c;
        if (escapado) escapado = false;
        else if (c === '\\') escapado = true;
        else if (c === '"') enCadena = false;
        continue;
      }
      if (c === '"') { enCadena = true; out += c; continue; }

      if (c === ',') {
        let j = i + 1;
        while (j < s.length && /\s/.test(s[j])) j += 1;
        // Estamos dentro de un objeto hijo cuyo padre es un array y comienza
        // otro objeto: la única estructura válida es cerrar antes el hijo.
        if (s[j] === '{' && pila.at(-1) === '{' && pila.at(-2) === '[') {
          out += '}';
          pila.pop();
          insertados.push('}');
        }
        out += c;
        continue;
      }
      if (c === '{' || c === '[') {
        pila.push(c);
        out += c;
        continue;
      }
      if (c === '}' || c === ']') {
        const esperado = c === '}' ? '{' : '[';
        if (pila.at(-1) !== esperado) return null;
        pila.pop();
        out += c;
        continue;
      }
      out += c;
    }
    if (enCadena) return null;
    while (pila.length) {
      const cierre = pila.pop() === '{' ? '}' : ']';
      out += cierre;
      insertados.push(cierre);
    }
    if (!insertados.length) return null;

    let valor;
    try { valor = parsearEstricto(out); } catch (_) { return null; }
    valor = normalizarBatchAlias(valor);
    if (validarSobre(valor)) return null;
    return { valor, bruto: out, cierres: insertados.join('') };
  }

  // El razonamiento no es una solicitud. Los adapters que exportan cadena de
  // pensamiento (deepseek, chatgpt, kimi, qwen) la envuelven en
  // [thinking]...[/thinking], y ahí adentro el modelo suele redactar borradores
  // ("voy a emitir {"tool":"edit","args":{...}}") antes del JSON real de abajo.
  // Contarlos hacía que un turno con UNA sola tool válida se rechazara por
  // "multiple standalone tool requests", y peor: un borrador con "..." de
  // placeholder podía ejecutarse como si fuera el pedido. Se enmascara con
  // espacios (no se recorta) para que los índices de objetosBalanceados sigan
  // apuntando al mismo lugar que en el texto original.
  const RANGOS_THINKING = /\[thinking\][\s\S]*?(?:\[\/thinking\]|$)/gi;
  const enmascararThinking = texto =>
    String(texto || '').replace(RANGOS_THINKING, tramo => ' '.repeat(tramo.length));

  const XML_TOOL_CALL = /<tool_call\b[^>]*>[\s\S]*?<\/tool_call\s*>/gi;
  const XML_FENCE = /(?:^|\n)[ \t]{0,3}```[ \t]*xml\b[ \t]*\r?\n?([\s\S]*?)(?:\r?\n[ \t]{0,3}```[ \t]*(?=\r?\n|$)|$)/gi;

  function xmlEntityDecode(value) {
    return String(value || '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }

  function xmlTextValue(raw) {
    const text = String(raw || '').trim();
    const cdata = text.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
    const value = cdata ? cdata[1] : xmlEntityDecode(text.replace(/<[^>]+>/g, ''));
    const trimmed = value.trim();
    if (/^(?:true|false|null|-?\d|\{|\[)/.test(trimmed)) {
      try { return JSON.parse(trimmed); } catch (_) {}
    }
    // CDATA conserva exactamente indentación y saltos; texto XML ordinario se
    // recorta como los demás argumentos escalares del contrato.
    return cdata ? value : trimmed;
  }

  function xmlAttr(tag, name) {
    const match = String(tag || '').match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
    return xmlEntityDecode(match?.[1] ?? match?.[2] ?? '');
  }

  function parsearToolXml(raw) {
    if (/<!DOCTYPE|<!ENTITY/i.test(raw)) {
      return { error: 'invalid tool XML: DOCTYPE and ENTITY are not allowed' };
    }
    const open = String(raw).match(/^\s*<tool_call\b[^>]*>/i)?.[0] || '';
    const body = String(raw).slice(open.length).replace(/<\/tool_call\s*>\s*$/i, '');
    const name = xmlAttr(open, 'name')
      || xmlEntityDecode(body.match(/<name\b[^>]*>([\s\S]*?)<\/name\s*>/i)?.[1] || '').trim();
    if (!name) return { error: 'invalid tool XML: tool_call requires name' };
    const args = {};
    const container = body.match(/<(?:arguments|args)\b[^>]*>([\s\S]*?)<\/(?:arguments|args)\s*>/i)?.[1] ?? body;
    const argPattern = /<arg\b([^>]*)>([\s\S]*?)<\/arg\s*>/gi;
    let match;
    while ((match = argPattern.exec(container))) {
      const key = xmlAttr(match[1], 'name') || xmlAttr(match[1], 'key');
      if (!key) return { error: 'invalid tool XML: every arg requires name' };
      if (Object.prototype.hasOwnProperty.call(args, key)) {
        return { error: `invalid tool XML: duplicate arg "${key}"` };
      }
      args[key] = xmlTextValue(match[2]);
    }
    const call = { tool: name, args };
    const problem = validarSobre(call);
    return problem ? { error: `invalid tool XML: ${problem}` } : { call };
  }

  function validarXml(texto) {
    const source = String(texto || '').trim();
    if (!/<tool_call\b/i.test(source)) return null;
    const fenced = [...source.matchAll(XML_FENCE)];
    let executable = '';
    if (fenced.length) {
      const last = fenced.at(-1);
      if (source.slice((last.index || 0) + last[0].length).trim()) return null;
      executable = last[1].trim();
    } else {
      executable = source;
    }
    const blocks = [...executable.matchAll(XML_TOOL_CALL)].map(item => item[0]);
    if (!blocks.length) {
      return { ok: false, code: 'tool_xml_incomplete', error: 'incomplete tool XML: tool_call never closes' };
    }
    const residue = executable.replace(XML_TOOL_CALL, '').trim();
    // XML suelto sólo es ejecutable si ocupa el mensaje completo. Dentro de
    // un fence xml también prohibimos prosa: evita ejecutar ejemplos citados.
    if (residue) return null;
    const calls = [];
    for (const block of blocks) {
      const parsed = parsearToolXml(block);
      if (parsed.error) return { ok: false, code: 'tool_xml_invalid', bruto: block, error: parsed.error };
      calls.push(parsed.call);
    }
    if (calls.length === 1) {
      return {
        ok: true, tool: calls[0].tool, args: calls[0].args,
        bruto: blocks[0], code: 'tool_xml', toolFormat: 'xml', error: null,
      };
    }
    if (calls.length > BATCH_MAX) {
      return { ok: false, code: 'tool_xml_batch_too_large', error: `tool XML batch exceeds ${BATCH_MAX} calls` };
    }
    const tools = calls.map((call, index) => ({ id: `xml-${index + 1}`, ...call }));
    const mode = tools.every(item => TOOLS_SOLO_LECTURA.has(item.tool)) ? 'parallel' : 'sequence';
    return {
      ok: true, tool: 'multi_tool', args: { mode, tools }, batch: true,
      mode, tools, bruto: blocks.join('\n'), code: 'tool_xml_batch',
      toolFormat: 'xml', error: null,
    };
  }

  // Qué le falta exactamente a una solicitud que quedó abierta. Sin esto el
  // error decía sólo "does not close" y culpaba al DOM, así que el modelo
  // reemitía el MISMO JSON roto una y otra vez. El caso real: editar código con
  // llaves (SourcePawn, C) y terminar un string en "...(int tank)\n{" — la
  // llave de adentro del string le hace perder la cuenta y cierra con "}]}"
  // cuando faltaba un "}" más.
  // Guarda la pila real de delimitadores abiertos, no un contador: para cerrar
  // hay que respetar el ORDEN ("]" antes que "}" si el array quedó adentro).
  function colaSinCerrar(texto) {
    const s = String(texto || '');
    let inicio = -1, enCadena = false, escapado = false;
    const pila = [];
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (enCadena) {
        if (escapado) { escapado = false; continue; }
        if (c === '\\') { escapado = true; continue; }
        if (c === '"') enCadena = false;
        continue;
      }
      if (c === '"') { enCadena = true; continue; }
      if (c === '{' || c === '[') {
        if (!pila.length) inicio = i;
        pila.push(c);
      } else if (c === '}' || c === ']') {
        if (pila[pila.length - 1] === (c === '}' ? '{' : '[')) {
          pila.pop();
          if (!pila.length) inicio = -1;
        }
      }
    }
    if (!pila.length || inicio < 0) return null;
    return {
      inicio,
      cadenaAbierta: enCadena,
      cierre: pila.slice().reverse().map(c => (c === '{' ? '}' : ']')).join(''),
      abrePorObjeto: pila[0] === '{',
      bruto: s.slice(inicio),
    };
  }

  const TOOL_FIX_JSON = 'vesper_tool_fix_json';

  // El envelope de recuperación nunca ejecuta por sí mismo. Sólo desempaqueta
  // un JSON que vuelve a pasar por el mismo contrato y el mismo guard de tools.
  // Así Vesper puede reparar cierres estructurales sin relajar la validación ni
  // ejecutar un bash/edit cuyo contenido siga siendo ambiguo.
  function repararEnvelope(valor, bruto) {
    if (valor?.tool !== TOOL_FIX_JSON) return null;
    const extra = Object.keys(valor).filter(k => !['id', 'tool', 'args'].includes(k));
    if (extra.length) return { ok: false, code: 'tool_fix_invalid', bruto, error: `vesper_tool_fix_json keys not allowed: ${extra.join(', ')}` };
    const fixArgs = valor.args && typeof valor.args === 'object' && !Array.isArray(valor.args)
      ? valor.args : {};
    const fixExtra = Object.keys(fixArgs).filter(k => !['call', 'json'].includes(k));
    if (fixExtra.length) {
      return { ok: false, code: 'tool_fix_invalid', bruto, error: `vesper_tool_fix_json args not allowed: ${fixExtra.join(', ')}` };
    }
    const structured = fixArgs.call && typeof fixArgs.call === 'object' && !Array.isArray(fixArgs.call)
      ? fixArgs.call : null;
    const payload = typeof fixArgs.json === 'string' ? fixArgs.json : '';
    if (structured && payload.trim()) {
      return { ok: false, code: 'tool_fix_invalid', bruto, error: 'vesper_tool_fix_json must use either args.call or args.json, not both' };
    }
    if (!structured && !payload.trim()) {
      return { ok: false, code: 'tool_fix_invalid', bruto, error: 'vesper_tool_fix_json.args requires a structured call or non-empty json string' };
    }
    let nested;
    try { nested = structured || parsearEstricto(payload); }
    catch (error) {
      return { ok: false, code: 'tool_fix_invalid', bruto, error: `vesper_tool_fix_json payload invalid: ${error.message}` };
    }
    if (nested?.tool === TOOL_FIX_JSON) {
      return { ok: false, code: 'tool_fix_invalid', bruto, error: 'vesper_tool_fix_json cannot wrap itself' };
    }
    const normalizado = normalizarLlamadaAlias(normalizarBatchAlias(nested));
    const problema = validarSobre(normalizado);
    if (problema) return { ok: false, code: 'tool_fix_invalid', bruto, error: `vesper_tool_fix_json payload invalid: ${problema}` };
    if (Array.isArray(normalizado.tools)) {
      const tools = normalizado.tools.map((item, index) => {
        const child = normalizarLlamadaAlias(item);
        return {
          id: String(child.id || `tool-${index + 1}`).trim(),
          tool: child.tool.trim(), args: child.args || {},
        };
      });
      return {
        ok: true, tool: 'multi_tool', args: { mode: normalizado.mode, tools },
        batch: true, mode: normalizado.mode, tools, bruto,
        reparado: TOOL_FIX_JSON, fixJson: true, originalBruto: structured || payload, error: null,
      };
    }
    return {
      ok: true, id: normalizado.id == null ? '' : String(normalizado.id).trim(),
      tool: normalizado.tool, args: normalizado.args || {}, bruto,
      reparado: TOOL_FIX_JSON, fixJson: true, originalBruto: structured || payload, error: null,
    };
  }

  // El fragmento sin cerrar puede ser una tool o un batch.
  // El fragmento sin cerrar llega hasta el final del TEXTO, así que arrastra lo
  // que venga después del JSON: casi siempre el ``` de cierre del bloque, a
  // veces prosa. Pegarle los cierres a eso produce basura que no parsea, y por
  // eso la reparación no funcionaba nunca en un mensaje real —sólo con el JSON
  // pelado—. Se recorta en el último carácter que puede terminar un valor JSON.
  // Se prueba a soltar líneas del final: el ``` de cierre y cualquier prosa
  // posterior viven en sus propias líneas, así que quitarlas de a una encuentra
  // el JSON sin tener que adivinar dónde termina. Tope corto —el bloque de la
  // tool es lo último que escribe el modelo, no hay que buscar lejos.
  const MAX_LINEAS_SOBRANTES = 6;

  function analizarCola(texto) {
    const cola = colaSinCerrar(texto);
    if (!cola || cola.cadenaAbierta || !cola.abrePorObjeto) return { cola };

    let candidato = cola.bruto;
    for (let intento = 0; intento <= MAX_LINEAS_SOBRANTES; intento++) {
      const propia = colaSinCerrar(candidato);
      // Si ya no queda nada abierto, se pasó de recorte: no hay nada que cerrar.
      if (propia && !propia.cadenaAbierta) {
        const bruto = candidato + propia.cierre;
        let valor = null;
        try { valor = parsearEstricto(bruto); } catch (_) { valor = null; }
        if (valor && !validarSobre(valor) && !Array.isArray(valor.tools)) {
          return {
            cola: { ...cola, cierre: propia.cierre }, bruto,
            id: valor.id == null ? '' : String(valor.id).trim(),
            tool: String(valor.tool || '').trim(), args: valor.args || {},
          };
        }
      }
      const corte = candidato.lastIndexOf('\n');
      if (corte < 0) break;
      candidato = candidato.slice(0, corte).replace(/[\s`]+$/, '');
    }
    return { cola };
  }

  function detalleIncompleto(texto) {
    const { cola, tool } = analizarCola(texto);
    if (!cola) return '';
    if (cola.cadenaAbierta) {
      return ' — a string value is still open (no closing quote), so it arrived cut off mid-value';
    }
    const faltan = [];
    const corchetes = (cola.cierre.match(/\]/g) || []).length;
    const llaves = (cola.cierre.match(/\}/g) || []).length;
    if (corchetes) faltan.push(`${corchetes} "]"`);
    if (llaves) faltan.push(`${llaves} "}"`);
    const falta = faltan.length ? ` — it is missing ${faltan.join(' and ')} at the very end` : '';
    return falta;
  }

  const AVISO_CIERRE = 'Re-emit the SAME call with the closer(s) added. Note: a "{"'
    + ' or "}" that appears inside a string value is text, not structure — it does'
    + ' not need to be balanced and must not be counted when closing the object.';
  const AVISO_STRING_TRUNCADA = 'The value was cut off inside a string. Do not append only a quote, brace, or bracket to a partial command. '
    + 'Re-emit the complete original call from the beginning with the full string value. Do not execute or infer a partial bash, edit, write, or other mutating payload; '
    + 'if the full value cannot fit, split the work into smaller complete calls.';

  // El fallo más común de JSON en tools con bash/edit/write: comillas dobles
  // sin escapar dentro de un valor (grep "patrón", python -c "..."), o un
  // escape que JSON no admite (\| \d \s de una regex escrita en el string).
  // Vesper NO lo repara —es contenido, no estructura, y en un comando mutante
  // adivinar qué comilla escapar cambia lo que se ejecuta— pero sí puede
  // señalar exactamente qué corregir.
  function pistaJsonContenido(bruto) {
    const s = String(bruto || '');
    let enCadena = false, escapado = false;
    for (let i = 0; i < s.length; i += 1) {
      const c = s[i];
      if (!enCadena) { if (c === '"') enCadena = true; continue; }
      if (escapado) {
        if (!'"\\/bfnrtu'.includes(c)) {
          return ` A string value contains an invalid JSON escape "\\${c}". JSON only allows \\" \\\\ \\/ \\b \\f \\n \\r \\t \\uXXXX. `
            + 'For a literal backslash (e.g. a regex \\| \\d \\s written inside the command) use \\\\, or rewrite the value without the backslash.';
        }
        escapado = false;
        continue;
      }
      if (c === '\\') { escapado = true; continue; }
      if (c === '"') {
        let j = i + 1;
        while (j < s.length && /\s/.test(s[j])) j += 1;
        if (!',}]:'.includes(s[j])) {
          return ' A string value ends earlier than intended — almost always an unescaped double quote inside the value '
            + '(typical in a bash command like grep "pattern" or python -c "code"). Escape every literal double quote inside the value as \\", '
            + 'or use single quotes in the shell. Do not change the command otherwise.';
        }
        enCadena = false;
      }
    }
    return '';
  }

  // Cuando el modelo manda 2+ tools sueltas, casi siempre quería un batch:
  // decirle "usá un batch" sin mostrarle el sobre lo obliga a recordar un
  // contrato que no tiene a mano, y suele reintentar mal. Se lo armamos con SUS
  // llamadas para que sólo lo copie.
  function sugerenciaBatch(solicitudes) {
    const llamadas = [];
    for (const { bruto } of solicitudes) {
      let valor;
      try { valor = parsearEstricto(bruto); } catch (_) { return ''; }
      // Si ya venía un batch entre medio, no inventamos cómo fusionarlo.
      if (!valor || Array.isArray(valor.tools) || typeof valor.tool !== 'string') return '';
      const tool = valor.tool.trim();
      if (!tool || tool === 'multi_tool') return '';
      llamadas.push({ tool, args: valor.args || {} });
    }
    // El sobre acepta entre BATCH_MIN y BATCH_MAX hijos (validarSobre).
    if (llamadas.length < BATCH_MIN || llamadas.length > BATCH_MAX) return '';
    const vistos = new Map();
    const tools = llamadas.map(({ tool, args }) => {
      const n = (vistos.get(tool) || 0) + 1;
      vistos.set(tool, n);
      // El id sólo admite [A-Za-z0-9._-] y 64 chars.
      const base = tool.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60);
      return { id: n > 1 ? `${base}-${n}` : base, tool, args };
    });
    return JSON.stringify({ mode: 'parallel', tools });
  }

  // Cuando el modelo emite varias tools sueltas en vez de un multi_tool, Vesper
  // las fusiona en UN solo batch (entre BATCH_MIN y BATCH_MAX). El modo se elige conservador:
  // solo 'parallel' si todas son de solo lectura; si hay cualquier mutación se
  // usa 'sequence' para no correr edits/writes concurrentes y pisarse el
  // archivo. Si no se pueden fusionar de forma segura, devuelve null para que
  // el flujo caiga en el rechazo con sugerencia como antes.
  function fusionarStandalones(solicitudes) {
    if (!Array.isArray(solicitudes) || solicitudes.length < BATCH_MIN || solicitudes.length > BATCH_MAX) return null;
    const llamadas = [];
    const cierresReparados = [];
    for (const { bruto } of solicitudes) {
      let valor;
      try {
        valor = parsearEstricto(bruto);
      } catch (_) {
        // Un JSON bien cerrado pero con controles crudos dentro de strings
        // (saltos, tabs) parsea al escapar los controles: neutro, mismo valor.
        const sinControles = escaparControlEnCadenas(bruto);
        if (sinControles !== bruto) {
          try { valor = parsearEstricto(sinControles); } catch (_) { valor = null; }
        }
        if (!valor) {
          // Si una tool suelta vino sin cerrar del todo, se repara antes de
          // fusionar. Así un lote de 4 tools con 1-2 llaves faltantes se
          // convierte en un único multi_tool completo en vez de descartar el
          // lote entero o ejecutar un subconjunto.
          const reparacion = repararCierresDeterministas(bruto);
          if (!reparacion?.valor) return null;
          valor = reparacion.valor;
          if (reparacion.cierres) cierresReparados.push(reparacion.cierres);
        }
      }
      if (!valor || typeof valor !== 'object' || Array.isArray(valor)
          || typeof valor.tool !== 'string'
          || Array.isArray(valor.tools) || Array.isArray(valor.children)) return null;
      const normalizado = normalizarBatchAlias(valor);
      if (Array.isArray(normalizado.tools) || typeof normalizado.tool !== 'string') return null;
      const child = normalizarLlamadaAlias(normalizado);
      if (typeof child !== 'object' || Array.isArray(child) || typeof child.tool !== 'string'
          || !child.tool.trim() || child.tool.trim() === 'multi_tool') return null;
      if (!child.args || typeof child.args !== 'object' || Array.isArray(child.args)) return null;
      llamadas.push({ tool: child.tool.trim(), args: child.args });
    }
    if (llamadas.length !== solicitudes.length || llamadas.length < BATCH_MIN || llamadas.length > BATCH_MAX) return null;

    const vistos = new Map();
    const tools = llamadas.map(({ tool, args }) => {
      const n = (vistos.get(tool) || 0) + 1;
      vistos.set(tool, n);
      const base = tool.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60);
      return { id: n > 1 ? `${base}-${n}` : base, tool, args };
    });

    const mode = tools.every(item => TOOLS_SOLO_LECTURA.has(item.tool)) ? 'parallel' : 'sequence';
    return { mode, tools, cierres: cierresReparados.join(''), reparaciones: cierresReparados.length };
  }

  // Un cerco ``` abre o cierra al comienzo de su línea. Un ```json escrito
  // DENTRO de un valor de string —común cuando la tool edita documentación o
  // fixtures que hablan de bloques json— no abre nada. Escanear por substring
  // hacía que el extractor eligiera ese ```json interno, devolviera '' y el
  // turno quedara sin ejecutar en silencio ({ ok:false, error:null }).
  const CERCO_JSON_ABRE = /(?:^|\n)[ \t]{0,3}```[ \t]*json\b[ \t]*\r?\n?/gi;
  const aperturasCercoJson = s => [...s.matchAll(CERCO_JSON_ABRE)];
  const indiceCierreCerco = (s, inicio) => {
    for (let p = s.indexOf('```', inicio); p >= 0; p = s.indexOf('```', p + 3)) {
      if (p === 0 || s[p - 1] === '\n') return p;
    }
    return -1;
  };

  function extraerBloquesJson(texto) {
    const s = String(texto || '');
    const bloques = [];
    const aperturas = aperturasCercoJson(s);
    for (let i = 0; i < aperturas.length; i += 1) {
      const apertura = aperturas[i];
      const inicio = apertura.index + apertura[0].length;
      const proximaApertura = aperturas[i + 1]?.index ?? s.length;
      const cierre = indiceCierreCerco(s, inicio);
      const fin = cierre >= 0 && cierre < proximaApertura ? cierre : proximaApertura;
      bloques.push(s.slice(inicio, fin).trim());
    }
    return bloques.filter(Boolean);
  }

  function extraerFuenteEjecutable(texto) {
    const s = String(texto || '');
    // El contrato visible es el último bloque JSON explícito. Un bloque sin
    // etiqueta json no es una tool: puede ser código, documentación o una
    // respuesta citada. Si el cierre ``` falta, no se ejecuta nada.
    const aperturas = aperturasCercoJson(s);
    if (!aperturas.length) return '';
    const apertura = aperturas.at(-1);
    const inicio = apertura.index + apertura[0].length;
    const cierre = indiceCierreCerco(s, inicio);
    const cuerpo = s.slice(inicio, cierre >= 0 ? cierre : s.length).trim();

    // Sólo se permite un objeto JSON completo dentro del bloque etiquetado.
    // No se extrae un objeto desde prosa, ni se ignora texto posterior al
    // objeto. El envelope visual es parte del contrato, no una sugerencia.
    if (!cuerpo.startsWith('{')) return '';
    const objetos = objetosBalanceados(cuerpo);
    if (objetos.length !== 1 || objetos[0].inicio !== 0
        || objetos[0].fin !== cuerpo.length - 1) {
      // Un bloque json abierto puede estar truncado. Se conserva sólo para
      // producir tool_json_incomplete/tool_string_truncated; nunca podrá pasar
      // JSON.parse ni llegar a ejecución.
      return cuerpo;
    }
    return cuerpo;
  }

  // Rescate conservador para proveedores que sí dibujan un code fence, pero
  // omiten la etiqueta `json`. Sólo se acepta el ÚLTIMO bloque visible,
  // cerrado, sin lenguaje y con un único objeto completo de apariencia tool.
  function extraerFuenteSinEtiqueta(texto) {
    const s = String(texto || '');
    const marcador = /(?:^|\n)[ \t]{0,3}```([^\r\n`]*)[ \t]*(?:\r?\n|$)/g;
    const bloques = [];
    let abierto = null;
    let match;
    while ((match = marcador.exec(s))) {
      const marcaInicio = match.index + (match[0].startsWith('\n') ? 1 : 0);
      const sufijo = String(match[1] || '').trim().toLowerCase();
      if (!abierto) {
        abierto = { lenguaje: sufijo, contenidoInicio: marcador.lastIndex };
        continue;
      }
      // Un cierre Markdown no lleva info-string. Una línea ```json dentro de
      // un fence plano es contenido, no el final del bloque.
      if (sufijo) continue;
      bloques.push({
        lenguaje: abierto.lenguaje,
        cuerpo: s.slice(abierto.contenidoInicio, marcaInicio).trim(),
        fin: marcador.lastIndex,
      });
      abierto = null;
    }
    const ultimo = bloques.at(-1);
    if (!ultimo || ultimo.lenguaje || s.slice(ultimo.fin).trim()) return '';
    const cuerpo = ultimo.cuerpo;
    if (!cuerpo.startsWith('{') || !pareceSolicitud(cuerpo)) return '';
    const objetos = objetosBalanceados(cuerpo);
    if (objetos.length !== 1 || objetos[0].inicio !== 0
        || objetos[0].fin !== cuerpo.length - 1) return '';
    return cuerpo;
  }

  // Último salvavidas: algunos proveedores entregan el objeto como todo el
  // turno, sin cerco Markdown alguno. No extraemos JSON desde prosa; para que
  // sea ejecutable debe ser un único objeto balanceado que ocupe el mensaje
  // completo y tenga forma de solicitud de tool.
  function extraerFuenteDesnuda(texto) {
    const cuerpo = String(texto || '').trim();
    if (!cuerpo.startsWith('{') || !pareceSolicitud(cuerpo)) return '';
    const objetos = objetosBalanceados(cuerpo);
    if (objetos.length !== 1 || objetos[0].inicio !== 0
        || objetos[0].fin !== cuerpo.length - 1) return '';
    return cuerpo;
  }

  function validarBase(texto) {
    const original = enmascararThinking(texto);
    if (esResultadoTool(original)) {
      return { ok: false, code: 'tool_result_not_request', error: null };
    }
    const xml = validarXml(original);
    if (xml) return xml;
    // Un JSON dentro de una explicación no es una orden. Este caso aparece
    // cuando ChatGPT dice que Vesper no está expuesta como herramienta y cita
    // {"tool":...} como ejemplo: sin esta guarda, el supervisor CDP lo toma
    // como una llamada real y espera una tool que nunca se ejecutará. Pero NO
    // se decide acá: si además emitió 2+ tools completas y válidas en cercos,
    // está pidiendo ejecutar una secuencia (nadie cita 3 ejemplos) — se resuelve
    // más abajo, cuando ya sabemos cuántas solicitudes reales hay.
    const quoted = esJsonInformativoCitado(original);
    const fuentes = extraerBloquesJson(original);
    const fuenteSinEtiqueta = fuentes.length ? '' : extraerFuenteSinEtiqueta(original);
    const fuenteDesnuda = fuentes.length || fuenteSinEtiqueta ? '' : extraerFuenteDesnuda(original);
    const s = fuenteSinEtiqueta || fuenteDesnuda || extraerFuenteEjecutable(original);
    if (!s) return { ok: false, code: quoted ? 'tool_json_quoted' : undefined, error: null };
    const rescatarFormato = resultado => {
      if ((!fuenteSinEtiqueta && !fuenteDesnuda) || !resultado?.ok) return resultado;
      const desnuda = Boolean(fuenteDesnuda);
      return {
        ...resultado,
        code: desnuda ? 'tool_bare_json' : 'tool_unlabeled_fence',
        reparado: desnuda ? 'bare_json' : 'unlabeled_fence',
        repairKind: desnuda ? 'bare_json' : 'unlabeled_fence',
        ...(desnuda ? { bareJson: true } : { unlabeledFence: true }),
      };
    };
    const objetos = objetosBalanceados(s);
    // Multiple explicit JSON blocks are never silently collapsed to the last
    // one. If more than one complete tool request is visible, force a single
    // batch/turn so Vesper cannot execute a surprising subset of the response.
    const solicitudesCerradas = [];
    const cierresPreReparados = [];
    const _esFormaSolicitud = (valor) => valor && typeof valor === 'object' && !Array.isArray(valor)
      && (Object.prototype.hasOwnProperty.call(valor, 'tool')
        || Object.prototype.hasOwnProperty.call(valor, 'tools')
        || Object.prototype.hasOwnProperty.call(valor, 'children'));
    for (const fuente of fuentes) {
      const objetosFuente = objetosBalanceados(fuente);
      if (!objetosFuente.length) {
        // Un bloque ```json sin ningún objeto completo puede ser una tool
        // suelta mal cerrada. Se repara acá para que después pueda fusionarse
        // con las demás; si se deja fuera, el lote se ejecuta incompleto y en
        // silencio.
        const recortada = String(fuente || '').trim();
        if (recortada.startsWith('{') && pareceSolicitud(recortada)) {
          const reparada = repararCierresDeterministas(recortada);
          if (reparada?.valor && reparada.bruto) {
            solicitudesCerradas.push({ bruto: reparada.bruto });
            if (reparada.cierres) cierresPreReparados.push(reparada.cierres);
          }
        }
        continue;
      }

      // Antes: si había prosa entre dos objetos ("primero X" {tool} "ahora Y"
      // {tool}), se descartaba el bloque entero y se terminaba ejecutando en
      // silencio sólo la última. ChatGPT emite justo así. Ahora la prosa entre
      // tools no descarta nada: se recolectan todas y el flujo de abajo las
      // fusiona en un multi_tool. Sólo se ignora si un objeto NO tiene forma
      // de solicitud (ahí sí puede ser un ejemplo citado, no una llamada).
      const candidatos = [];
      let todosSonSolicitud = true;
      for (const objeto of objetosFuente) {
        if (!pareceSolicitud(objeto.bruto)) { todosSonSolicitud = false; break; }
        // Igual que en validarBase: un objeto con controles crudos (saltos,
        // tabs) no parsea estricto pero sí al escapar los controles. Sin esto
        // el bloque se descartaba del lote y el resto se ejecutaba como subset
        // en silencio. Se guarda el TEXTO reparado para que el downstream que
        // re-parsea bruto (fusión, detección de batch) también lo acepte.
        let valor = null;
        let bruto = objeto.bruto;
        try {
          valor = parsearEstricto(bruto);
        } catch (_) {
          const reparado = intentarReparacionesNeutras(bruto);
          if (reparado) { valor = reparado.valor; bruto = reparado.texto; }
        }
        if (valor && _esFormaSolicitud(valor)) {
          candidatos.push({ bruto, inicio: objeto.inicio, fin: objeto.fin });
        } else { todosSonSolicitud = false; break; }
      }
      if (!todosSonSolicitud || !candidatos.length) continue;
      for (const c of candidatos) {
        if (!solicitudesCerradas.some(x => String(x.bruto).trim() === String(c.bruto).trim())) {
          solicitudesCerradas.push(c);
        }
      }
    }

    // Resolución del caso "prosa de duda + tools reales" (ver `quoted` arriba).
    // Una sola tool + "no tengo / no puedo" = ejemplo citado (histórico). Dos o
    // más tools completas que pasan el contrato = secuencia que el modelo pide
    // ejecutar de verdad.
    if (quoted) {
      const _esToolEjecutable = (bruto) => {
        try { return !validarSobre(normalizarBatchAlias(parsearEstricto(String(bruto || '')))); }
        catch (_) { return false; }
      };
      const validas = solicitudesCerradas.filter(x => _esToolEjecutable(x.bruto));
      if (validas.length < 2) return { ok: false, code: 'tool_json_quoted', error: null };
    }

    if (solicitudesCerradas.length > 1) {
      // Si el modelo ya escribió UN multi_tool válido entre los bloques, ese
      // envelope ES su consolidación explícita: se ejecuta y se ignoran los
      // bloques sueltos de alrededor (casi siempre repiten los mismos hijos, o
      // son el "voy a correr: X, Y" del modelo). No es un subset sorpresa —
      // el batch es el intent completo. Con 2+ batches distintos sí es
      // ambiguo y se cae al rechazo.
      const batchesValidos = [];
      for (const item of solicitudesCerradas) {
        let valor;
        try { valor = normalizarBatchAlias(parsearEstricto(item.bruto)); } catch (_) { continue; }
        if (valor && Array.isArray(valor.tools) && !validarSobre(valor)) {
          const tools = valor.tools.map((hijo, index) => {
            const child = normalizarLlamadaAlias(hijo);
            return {
              id: String(child.id || `tool-${index + 1}`).trim(),
              tool: child.tool.trim(),
              args: child.args || {},
            };
          });
          batchesValidos.push({ bruto: item.bruto, mode: valor.mode, tools,
            firma: JSON.stringify([valor.mode, tools.map(t => [t.tool, t.args])]) });
        }
      }
      // Un solo batch, o el mismo batch repetido (envelope + forma pelada, o
      // escrito dos veces): se ejecuta. 2+ batches DISTINTOS sí es ambiguo.
      const firmasUnicas = new Set(batchesValidos.map(b => b.firma));
      if (batchesValidos.length >= 1 && firmasUnicas.size === 1) {
        const { bruto, mode, tools } = batchesValidos[0];
        const sueltas = solicitudesCerradas.length - batchesValidos.length;
        const dupBatches = batchesValidos.length - 1;
        return {
          ok: true,
          tool: 'multi_tool',
          args: { mode, tools },
          batch: true,
          mode,
          tools,
          bruto,
          reparado: sueltas
            ? `batch_kept:ignored_${sueltas}_loose`
            : `batch_kept:deduped_${dupBatches}`,
          repairKind: 'batch_kept_amongst_loose',
          code: 'tool_batch_kept_amongst_loose',
          error: null,
        };
      }

      const fusion = fusionarStandalones(solicitudesCerradas);
      if (fusion) {
        const cierres = [...(fusion.cierres ? [fusion.cierres] : []), ...cierresPreReparados].join('');
        const reparado = cierres
          ? `standalone_tools_merged:${solicitudesCerradas.length}+structural_closers:${cierres}`
          : `standalone_tools_merged:${solicitudesCerradas.length}`;
        return {
          ok: true,
          tool: 'multi_tool',
          args: { mode: fusion.mode, tools: fusion.tools },
          batch: true,
          mode: fusion.mode,
          tools: fusion.tools,
          bruto: solicitudesCerradas.map(item => item.bruto).join('\n'),
          originalBruto: solicitudesCerradas.map(item => item.bruto).join('\n'),
          reparado,
          repairKind: cierres ? 'standalone_merge+structural_closers' : 'standalone_merge',
          code: 'tool_multiple_standalone_merged',
          error: null,
        };
      }
      const sobre = sugerenciaBatch(solicitudesCerradas);
      return {
        ok: false,
        code: 'tool_multiple_standalone',
        error: `${solicitudesCerradas.length} standalone tool requests detected in one message;`
          + ' only one runs per turn. Send ONE tool and wait for its result, or send'
          + ' them together as a single batch.'
          + (sobre
            ? ` For the calls you just wrote, that batch is exactly:\n${sobre}\n`
              + 'Emit that as the only JSON block (switch "parallel" to "sequence" if a'
              + ' later call needs the result of an earlier one).'
            : ` A batch takes between ${BATCH_MIN} and ${BATCH_MAX} tools; with more than that, send them one at a time.`),
      };
    }
    for (let i = objetos.length - 1; i >= 0; i--) {
      const bruto = objetos[i].bruto;
      if (!pareceSolicitud(bruto)) continue;

      // Si después de este objeto comenzó otra solicitud que todavía no
      // cerró, ésta ya no es la solicitud más reciente. Ejecutar la anterior
      // sería peor que esperar/corregir la nueva.
      if (pareceSolicitud(s.slice(objetos[i].fin + 1))) {
        const resto = s.slice(objetos[i].fin + 1);
        return {
          ok: false,
          code: 'tool_json_incomplete',
          error: `incomplete tool JSON: a newer request was started after the previous one and never closes${detalleIncompleto(resto)}. ${AVISO_CIERRE}`,
        };
      }

      let valor;
      let reparadoComas = false;
      let reparadoControles = false;
      try {
        valor = parsearEstricto(bruto);
      } catch (e) {
        const reparado = intentarReparacionesNeutras(bruto);
        if (!reparado) {
          return { ok: false, code: 'tool_json_invalid', bruto, error: `invalid tool JSON: ${e.message}${pistaJsonContenido(bruto)}${diagnosticarSintaxis(bruto, e)}` };
        }
        valor = reparado.valor;
        reparadoComas = reparado.comas;
        reparadoControles = reparado.controles;
      }
      // Etiqueta única para el mensaje y el branch: qué se reparó, en orden
      // de especificidad. Se usa igual en `reparado` (texto) y `repairKind`
      // (categoría) para que el generador de avisos no tenga que adivinar.
      const etiquetaReparo = reparadoControles
        ? (reparadoComas ? 'literal_control_chars+trailing_commas' : 'literal_control_chars')
        : (reparadoComas ? 'trailing_commas' : undefined);

      const esSolicitud = valor && typeof valor === 'object' && !Array.isArray(valor)
      && (Object.prototype.hasOwnProperty.call(valor, 'tool')
            || Object.prototype.hasOwnProperty.call(valor, 'tools')
            || Object.prototype.hasOwnProperty.call(valor, 'children'));
      if (!esSolicitud) continue;

      if (valor.tool === TOOL_FIX_JSON) return rescatarFormato(repararEnvelope(valor, bruto));

      const normalizado = normalizarBatchAlias(valor);
      const problema = validarSobre(normalizado);
      if (problema) return { ok: false, code: 'tool_contract_invalid', bruto, error: `invalid tool JSON: ${problema}` };

      if (Array.isArray(normalizado.tools)) {
        const tools = normalizado.tools.map((item, index) => {
          const child = normalizarLlamadaAlias(item);
          return {
            id: String(child.id || `tool-${index + 1}`).trim(),
            tool: child.tool.trim(),
            args: child.args || {},
          };
        });
        return rescatarFormato({
          ok: true,
          tool: 'multi_tool',
          args: { mode: normalizado.mode, tools },
          batch: true,
          mode: normalizado.mode,
          tools,
          bruto,
          error: null,
          reparado: etiquetaReparo,
          repairKind: etiquetaReparo,
        });
      }

      const llamada = normalizarLlamadaAlias(valor);
      return rescatarFormato({
        ok: true,
        id: llamada.id == null ? '' : String(llamada.id).trim(),
        tool: llamada.tool,
        args: llamada.args || {},
        bruto,
        reparado: etiquetaReparo,
        repairKind: etiquetaReparo,
        error: null,
      });
    }

    if (pareceSolicitud(s)) {
      // Si todas las cadenas y valores están completos y la única diferencia
      // son cierres estructurales, reparar localmente. Esto también cubre
      // batches con bash/edit: no se inventa payload y el resultado vuelve a
      // pasar por el parser estricto y el contrato antes de poder ejecutarse.
      const estructural = repararCierresDeterministas(s);
      if (estructural) {
        const normalizado = estructural.valor;
        if (Array.isArray(normalizado.tools)) {
          const tools = normalizado.tools.map((item, index) => {
            const child = normalizarLlamadaAlias(item);
            return {
              id: String(child.id || `tool-${index + 1}`).trim(),
              tool: child.tool.trim(), args: child.args || {},
            };
          });
          return {
            ok: true, tool: 'multi_tool', args: { mode: normalizado.mode, tools },
            batch: true, mode: normalizado.mode, tools,
            bruto: estructural.bruto, originalBruto: s,
            reparado: estructural.cierres, repairKind: 'structural_closers',
            code: 'tool_json_autoclosed', error: null,
          };
        }
        const llamada = normalizarLlamadaAlias(normalizado);
        return {
          ok: true, id: llamada.id == null ? '' : String(llamada.id).trim(),
          tool: llamada.tool, args: llamada.args || {},
          bruto: estructural.bruto, originalBruto: s,
          reparado: estructural.cierres, repairKind: 'structural_closers',
          code: 'tool_json_autoclosed', error: null,
        };
      }
      const analisis = analizarCola(s);
      const colaInfo = analisis?.cola;
      const stringTruncada = Boolean(colaInfo?.cadenaAbierta);

      // Un string abierto es contenido truncado: el mensaje llegó cortado a
      // la mitad (streaming interrumpido, modelo sin tokens). Cerrarlo con '"'
      // + delimitadores INVENTA el final de un valor que no está — justo lo que
      // el contrato prohíbe ("nunca añade comillas, texto ni valores"). En un
      // read con path a medias es inofensivo, pero en bash/edit/write ejecuta
      // un comando parcial y potencialmente destructivo: un `rm -rf` truncado,
      // un edit que reemplaza un fragmento incompleto de código. Se rechaza y
      // el modelo reemite completo; la rama de abajo devuelve
      // tool_string_truncated con AVISO_STRING_TRUNCADA. Esto además pone
      // verdes los tests autocierre/cierre, que ya exigían este rechazo.

      const reparacion = analisis?.bruto && analisis?.tool && !stringTruncada
        ? {
            tool: analisis.tool,
            id: analisis.id || '',
            json: analisis.bruto,
            cierre: colaInfo?.cierre || '',
            envelope: {
              tool: TOOL_FIX_JSON,
              args: {
                call: {
                  ...(analisis.id ? { id: analisis.id } : {}),
                  tool: analisis.tool, args: analisis.args || {},
                },
              },
            },
          }
        : null;
      return {
        ok: false,
        code: stringTruncada ? 'tool_string_truncated' : 'tool_json_incomplete',
        error: `incomplete tool JSON: the request never closes${detalleIncompleto(s)}. ${stringTruncada ? AVISO_STRING_TRUNCADA : AVISO_CIERRE}`,
        repairable: Boolean(reparacion),
        reparacion,
      };
    }
    return { ok: false, error: null };
  }

  const MARCA_RESCATE_PENSAMIENTO_FALSO = '\u2063[VESPER_INTERNAL_FAKE_THINKING_RESCUE_V1]\u2063';
  function validar(texto) {
    const fuente = String(texto || '');
    const fakeThinkingRescued = fuente.includes(MARCA_RESCATE_PENSAMIENTO_FALSO);
    const base = validarBase(fuente.split(MARCA_RESCATE_PENSAMIENTO_FALSO).join(''));
    const resultado = base?.ok && !base.toolFormat ? { ...base, toolFormat: 'json' } : base;
    return fakeThinkingRescued ? { ...resultado, fakeThinkingRescued: true } : resultado;
  }

  globalThis.__vigiliaValidar = {
    version: 12,
    validar, objetosBalanceados, recortarDesdeElFinal, enmascararThinking,
    parsearEstricto,     validarSobre, validarLlamada, clavesDuplicadas,
    esJsonInformativoCitado, extraerFuenteEjecutable, extraerFuenteSinEtiqueta, extraerFuenteDesnuda,
    extraerBloquesJson, repararEnvelope, validarXml, parsearToolXml, TOOL_FIX_JSON,

  };
})();
