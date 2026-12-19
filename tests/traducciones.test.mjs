// Comprueba que TODO texto de la interfaz tiene traducción y que no queda español visible en inglés: node tests/traducciones.test.mjs
// Si añades un texto nuevo y olvidas traducirlo, esta prueba falla y te dice cuál.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
const RAIZ = new URL('..', import.meta.url).pathname; const leer = (f) => fs.readFileSync(RAIZ + f, 'utf8'); const norm = (s) => s.replace(/\s+/g, ' ').trim();
const i18n = leer('js/i18n.js'); const EN = JSON.parse(i18n.match(/const EN = (\{[\s\S]*?\n\});\n/)[1]);
const d = new JSDOM(leer('index.html')).window.document; const claves = new Set();
d.querySelectorAll('[data-i18n]').forEach((e) => claves.add(norm(e.textContent))); d.querySelectorAll('[data-i18n-html]').forEach((e) => claves.add(norm(e.innerHTML)));
d.querySelectorAll('[data-i18n-attr]').forEach((e) => e.dataset.i18nAttr.split(',').forEach((a) => claves.add(e.getAttribute(a))));
const js = leer('js/script.js').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n'); const cripto = leer('js/cripto.js');
const LIT = "'((?:[^'\\\\\\n]|\\\\.)*)'"; const tomar = (re) => { for (const m of js.matchAll(re)) claves.add(m[1].replace(/\\'/g, "'")); };
tomar(new RegExp(`\\btx\\(\\s*${LIT}`, 'g')); tomar(new RegExp(`mostrarToast\\(\\s*${LIT}`, 'g')); tomar(new RegExp(`confirmar\\(\\s*${LIT}`, 'g')); tomar(new RegExp(`btnCola\\(\\s*${LIT}`, 'g'));
tomar(new RegExp(`btnAccion\\(\\s*'[\\w-]+',\\s*${LIT}`, 'g')); tomar(new RegExp(`new Error\\(\\s*${LIT}`, 'g')); tomar(new RegExp(`(?:err|errorDesbloqueo|bloquearAlbum)\\(\\s*${LIT}`, 'g'));
for (const m of js.matchAll(/const (?:MOTIVO_TEXTO|TIPO_REPORTE_TEXTO|TIPOS_NOVEDAD|TEXTO_ESTADO) = \{([^}]*)\}/g)) for (const v of m[1].matchAll(/:\s*'((?:[^'\\\n]|\\.)*)'/g)) claves.add(v[1]); // textos que viven dentro de objetos
for (const m of cripto.matchAll(/return '((?:[^'\\\n]|\\.)*)';/g)) if (/[a-z]{3}/.test(m[1])) claves.add(m[1]);
// Se revisan TODOS los argumentos (no solo el primero) de las llamadas que muestran textos, y los valores por defecto de sus parámetros:
// así un modal de confirmación con un texto sin traducir no se escapa.
const argumentos = (t, i) => { let d = 0, q = null, ini = i + 1; const res = []; for (let j = i; j < t.length; j++) { const c = t[j];
  if (q) { if (c === '\\') j++; else if (c === q) q = null; } else if (c === "'" || c === '"' || c === '`') q = c; else if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) { d--; if (d === 0) { res.push(t.slice(ini, j)); return res; } } else if (c === ',' && d === 1) { res.push(t.slice(ini, j)); ini = j + 1; } } return res; };
for (const nombre of ['confirmar', 'pedirTexto', 'mostrarToast']) for (const m of js.matchAll(new RegExp(`(?<![\\w.])${nombre}\\(`, 'g'))) for (const arg of argumentos(js, m.index + m[0].length - 1)) for (const l of arg.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) { const x = l[1].replace(/\\'/g, "'"); if (/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(x) && (x.includes(' ') || /^[A-ZÁÉÍÓÚÑ¿¡]/.test(x)) && !x.includes('${')) claves.add(x); }
for (const k of ['Origen no permitido', 'Sesión no válida', 'Formulario inválido', 'Falta el archivo', 'Tipo de archivo no permitido', 'El archivo pesa más de 20MB', 'Telegram rechazó el archivo', 'Demasiadas solicitudes. Espera unos segundos.']) claves.add(k); // mensajes que llegan del Worker
const sin = [...claves].filter((k) => k && /[A-Za-zÁÉÍÓÚÑáéíóúñ]{2}/.test(k) && !(k in EN) && !/^(fas|far) /.test(k) && !/^[a-z]+$/.test(k) && !k.includes('${'));
assert.deepEqual(sin, [], 'SIN TRADUCIR: ' + JSON.stringify(sin)); console.log(`OK ${claves.size} frases detectadas, todas con traducción`);
// ¿Queda español visible al cambiar a inglés? (aplica la misma traducción que hace la página)
const doc = new JSDOM(leer('index.html')).window.document; const dic = new Set(Object.keys(EN).filter((k) => EN[k] !== k)); const pendientes = [];
new Function('document', 'localStorage', 'navigator', i18n.replace(/^export /gm, '') + "\nsetIdioma('en', false); traducirDocumento();")(doc, { getItem: () => null, setItem() {} }, { language: 'en' });
const RELLENO = new Set(['pin-modal-title', 'confirm-modal-title', 'confirm-modal-message', 'confirm-modal-ok', 'btn-idioma', 'empty-state', 'desbloqueo-input', 'nov-form-titulo', 'nov-publicar', 'nov-cancelar', 'ap-modal-titulo', 'ap-guardar', 'album-crear', 'desbloqueo-ok', 'desbloqueo-titulo', 'desbloqueo-recup', 'album-secreto-etq', 'btn-submit', 'subida-titulo']); // los reemplaza el script al usarlos
doc.querySelectorAll('body *').forEach((e) => {
  if (e.closest('script,style,code,kbd,h1,svg') || RELLENO.has(e.id)) return;
  const propio = norm([...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
  const mira = (v, donde) => { if (v && dic.has(v)) pendientes.push(`${donde}: "${v.slice(0, 70)}" (${e.id || e.tagName})`); };
  mira(propio, 'texto'); for (const a of ['title', 'aria-label', 'placeholder', 'alt']) mira(e.getAttribute(a), a);
  if (/[áéíóúñ¿¡]/i.test(propio)) pendientes.push(`acentos: "${propio.slice(0, 70)}" (${e.id || e.tagName})`);
});
assert.deepEqual(pendientes, [], 'ESPAÑOL VISIBLE EN INGLÉS:\n  ' + pendientes.join('\n  ')); console.log('OK ninguna palabra en español queda visible en la versión en inglés');
