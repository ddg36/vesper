import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync('extensions/aihub/content-scripts/bold-hud.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const ajustes = fs.readFileSync('ui/modules/ajustes/view/ajustes.js', 'utf8');
const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');

// bold-hud SÍ corre en las páginas de AI (antes estaban en exclude_matches).
const boldBlock = manifest.content_scripts.find(c => (c.js || []).includes('content-scripts/bold-hud.js') && c.js.length === 1);
assert.ok(boldBlock, 'bloque bold-hud existe');
assert.ok(!boldBlock.exclude_matches, 'bold-hud NO excluye las páginas de AI');
assert.match(reinjector, /VIGILIA_ISOLATED[\s\S]*bold-hud\.js/, 'reinjector inyecta bold-hud en tabs ya abiertas');
assert.match(src, /globalThis\.__auroraBoldHud/, 'bold-hud tiene guarda de re-entrada + dispose');
assert.match(background, /AURORA_BOLD_GET_CONFIG[\s\S]*_addonOn\(states[\s\S]*'boldGreen'/,
  'GET_CONFIG dice si el add-on está encendido (cubre la carrera del dataset)');
assert.match(src, /reply\.enabled === false.*quitarStyle/s, 'bold-hud respeta enabled:false del SW');

// verde por defecto + gate del add-on
assert.match(src, /const VERDE = '#3ecf6a'/, 'verde legible por defecto');
assert.match(src, /dataset\?\.auroraBoldGreen === '0'/, 'respeta el toggle del add-on');

// 3 modos: verde / color de Aurora / personalizado
assert.match(src, /mode === 'aurora'[\s\S]*auroraAccent/, 'modo "aurora" usa el acento del tema');
assert.match(src, /mode === 'custom'[\s\S]*customColor/, 'modo "custom" usa el color propio');
assert.match(src, /return VERDE;/, 'fallback siempre verde');
assert.match(src, /AURORA_THEME_TOKENS' \|\| msg\?\.type === 'AURORA_THEME_CHANGED'/,
  'escucha el tema de Aurora en vivo');
assert.match(src, /if \(cambio && mode === 'aurora'\) updateStyles\(\)/, 'cambio de tema re-pinta si el modo es "aurora"');
assert.match(src, /@keyframes aurora-bold-shift/, 'bold-hud corre su propia copia del ciclo "Color de Aurora"');
assert.match(src, /mode === 'aurora' && auroraAnimated/, 'tema animado -> negrita anima, no color fijo');
assert.match(src, /msg\.tokens\?\.animated/, 'lee el flag animated del tema');
assert.match(background, /auroraAnimated: _currentAuroraThemeTokens\(\)\.animated === true/,
  'GET_CONFIG devuelve si el tema de Aurora es animado');

// scoped por proveedor
for (const host of ['chatgpt.com', 'claude.ai', 'chat.deepseek.com', 'gemini.google.com',
  'chat.qwen.ai', 'kimi.com', 'meta.ai', 'grok.com', 'x.ai', 'x.com', 'perplexity.ai', 'poe.com']) {
  assert.ok(src.includes(`'${host}'`), `scope para ${host}`);
}
assert.match(src, /'grok\.com', '\.response-content-markdown, \.streamdown-chat-md/, 'grok.com apunta al markdown de streamdown');
assert.match(src, /\[class\*="font-semibold"\]/, 'cubre la negrita de Meta (span.font-semibold, peso 600)');
assert.match(src, /\[class~="r-b88u0q"\]/, 'cubre la negrita de Grok en x.com (clase atómica de Twitter)');
assert.match(src, /'meta\.ai', '\.ur-markdown/, 'meta.ai apunta a .ur-markdown');
assert.match(src, /'x\.com', '\.r-1wbh5a2/, 'x.com apunta al contenedor de texto de Twitter');
assert.match(src, /host === 'x\.com'[\s\S]{0,200}conversation=[\s\S]{0,80}return ''/, 'x.com sólo aplica en la vista de Grok');
assert.match(background, /x\.com\/i\/grok\*/, 'el broadcast alcanza la ruta de Grok en x.com');
assert.match(src, /FALLBACK_SCOPE\s*=\s*'[^']*markdown/i, 'fallback markdown genérico');
assert.match(src, /:is\(pre, code, a, h1, h2, h3, h4\) :is\(\$\{BOLD\}\)[\s\S]*color: inherit/,
  'negrita en código/links/headers queda normal');

// background: GET pasa el acento, SET difunde settings (mode + color)
assert.match(background, /AURORA_BOLD_GET_CONFIG[\s\S]*auroraAccent: _currentAuroraThemeTokens\(\)\.accent/,
  'GET_CONFIG devuelve el acento actual de Aurora');
assert.match(background, /if \(msg\.config\?\.mode\) settings\.mode = msg\.config\.mode/,
  'SET_CONFIG difunde el modo elegido');
assert.match(background, /action: 'update', settings \}/, 'el cambio se difunde a las tabs sin recargar');

// Ajustes: Bold es un add-on "especial" con panel propio
assert.match(ajustes, /tier: 'especial', config: 'bold'/, 'Bold Green es un add-on especial');
assert.match(ajustes, /Especiales · con configuración propia/, 'subsección de especiales');
assert.match(ajustes, /\['aurora', 'Color de Aurora'\]/, 'opción "Color de Aurora"');
assert.match(ajustes, /aplicarBoldConfig\(\{ mode: m/, 'los 3 modos llaman aplicarBoldConfig');
assert.match(ajustes, /getJSON\('\/db\/extensions\/bold'\)[\s\S]*setBoldMode/, 'Ajustes carga modo + color guardados');

console.log('BOLD_HUD_OK');
