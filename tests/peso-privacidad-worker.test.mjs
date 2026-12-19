// Prueba de: aviso de peso al elegir archivo, modal de Privacidad y reglas, reCAPTCHA, Worker (file_id) y archivos de despliegue
// node tests/peso-privacidad-worker.test.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { crearPagina, tick } from './harness.mjs';
const RAIZ = new URL('..', import.meta.url).pathname; const leer = (f) => fs.readFileSync(RAIZ + f, 'utf8');

// ===== 1) Peso: el aviso sale AL ELEGIR, no al pulsar Publicar =====
let p = crearPagina(); await tick(); let { w, $ } = p; const T = p.T;
w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
const archivo = (nombre, tipo, mb) => { const f = new w.File(['x'], nombre, { type: tipo }); Object.defineProperty(f, 'size', { value: mb * 1024 * 1024 }); return f; };
const elegir = (...fs_) => { const inp = $('video-archivo'); Object.defineProperty(inp, 'files', { value: fs_, configurable: true }); inp.dispatchEvent(new w.Event('change')); };
$('btn-abrir-modal').click();
elegir(archivo('enorme.mp4', 'video/mp4', 300), archivo('normal.mp4', 'video/mp4', 50), archivo('foto.jpg', 'image/jpeg', 60));
assert.deepEqual(Array.from(T.estado.seleccion, (f) => f.name), ['normal.mp4', 'foto.jpg'], 'el video de 300 MB se rechaza al instante; la foto grande pasa (se recomprime) y el video normal también');
assert.ok(p.toasts().includes('"enorme.mp4" pesa más de 200MB'), 'y se avisa de inmediato, con el nombre');
// álbum privado: el tope es 19 MB para lo que no es imagen
T.estado.destino = { id: 'x', nombre: 'Mi álbum' }; elegir(archivo('v25.mp4', 'video/mp4', 25), archivo('v15.mp4', 'video/mp4', 15), archivo('foto.png', 'image/png', 40));
assert.deepEqual(Array.from(T.estado.seleccion, (f) => f.name), ['v15.mp4', 'foto.png'], 'en un álbum privado: 25 MB de video no, 15 MB sí, y la imagen grande sí');
assert.ok(p.toasts().includes('"v25.mp4" pesa más de 19MB (el máximo en álbumes privados)'));
T.estado.destino = null; elegir(archivo('v25.mp4', 'video/mp4', 25)); assert.equal(T.estado.seleccion.length, 1, 'en la galería pública 25 MB de video es normal (va a Catbox)');
p.$('btn-idioma').click(); T.estado.destino = null; elegir(archivo('enorme.mp4', 'video/mp4', 300)); assert.ok(p.toasts().includes('"enorme.mp4" is larger than 200MB'), 'el aviso sale en inglés si la página está en inglés');
console.log('OK 1) peso al elegir: se rechaza al instante lo que excede (200 MB en público, 19 MB en privado), las imágenes pasan y el aviso se traduce');

// ===== 2) Privacidad y reglas =====
p = crearPagina(); await tick(); ({ w, $ } = p);
assert.equal($('btn-privacidad').textContent, 'Privacidad y reglas'); assert.equal($('privacidad-modal').classList.contains('active'), false);
$('btn-privacidad').click(); assert.equal($('privacidad-modal').classList.contains('active'), true); $('privacidad-cerrar').click(); assert.equal($('privacidad-modal').classList.contains('active'), false);
$('btn-privacidad').click(); w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); assert.equal($('privacidad-modal').classList.contains('active'), false, 'Escape lo cierra');
const textoModal = $('privacidad-modal').textContent;
for (const palabra of ['GPS', '_GRECAPTCHA', 'Telegram', 'Catbox', 'Cloudflare', 'Google', 'cifran', 'bandera', 'GIF']) assert.ok(textoModal.includes(palabra), 'el modal debe mencionar: ' + palabra);
assert.equal(w.document.querySelector('.pie-recaptcha').textContent, 'Este sitio está protegido por reCAPTCHA.');
$('btn-idioma').click(); assert.equal($('privacidad-titulo').textContent, 'Privacy and rules'); assert.equal(w.document.querySelector('.pie-recaptcha').textContent, 'This site is protected by reCAPTCHA.'); assert.match($('privacidad-modal').textContent, /GPS location/); assert.match($('privacidad-modal').textContent, /Site rules/);
console.log('OK 2) modal Privacidad y reglas: abre, cierra (botón y Escape), menciona lo importante y está en inglés');

// ===== 3) reCAPTCHA: lo que Google exige hoy, y que el modal diga la verdad =====
const html = leer('index.html'), css = leer('css/style.css'), js = leer('js/script.js');
assert.match(css, /\.grecaptcha-badge\s*\{\s*visibility:\s*hidden/, 'el distintivo flotante se oculta...'); assert.ok(html.includes('class="pie-recaptcha"'), '...y por eso el sitio avisa de que usa reCAPTCHA, visible en el pie');
assert.ok(!/policies\.google\.com|Términos de Google|Google Terms/i.test(html), 'desde abril de 2026 Google pide NO enlazar su Política ni sus Términos junto al aviso de reCAPTCHA');
assert.ok(!/gtag|google-analytics|googletagmanager|plausible|hotjar|facebook\.net\/en_US\/fbevents/i.test(html + js), 'el modal dice "sin analítica ni publicidad": el código no carga ninguna');
assert.ok(/image\/gif/.test(js), 'el código excluye los GIF de la limpieza de metadatos (por eso el modal avisa de que no se limpian)');
const clavesLocales = new Set([...(js + html).matchAll(/['"`](pf_[a-z_]+)['"`]/g)].map((m) => m[1])); const permitidas = ['pf_idioma', 'pf_tema', 'pf_orden', 'pf_tutorial', 'pf_ultima_visita', 'pf_nov_visto', 'pf_alias', 'pf_albumes', 'pf_reportes'];
assert.deepEqual([...clavesLocales].filter((k) => !permitidas.includes(k)), [], 'el modal dice que en el navegador solo se guardan preferencias: si agregas un dato nuevo, actualiza el modal y esta lista');
console.log('OK 3) reCAPTCHA y verdad del modal: badge oculto con aviso visible, sin enlaces a términos de Google, sin analítica, GIF sin limpiar, y solo se guardan las preferencias permitidas');

// ===== 4) Worker: el file_id puede venir de varios campos =====
const wk = leer('backend/worker.js'); const idDeArchivo = new Function(wk.slice(wk.indexOf('const idDeArchivo'), wk.indexOf('async function subir')) + '\nreturn idDeArchivo;')();
assert.equal(idDeArchivo({ document: { file_id: 'D' } }), 'D'); assert.equal(idDeArchivo({ video: { file_id: 'V' } }), 'V', 'un mp4 que Telegram describe como video'); assert.equal(idDeArchivo({ animation: { file_id: 'A' } }), 'A', 'una grabación sin audio que describe como animación');
assert.equal(idDeArchivo({ video_note: { file_id: 'N' } }), 'N'); assert.equal(idDeArchivo({ document: { file_id: 'D' }, animation: { file_id: 'A' } }), 'D', 'si vienen varios, manda "document"');
assert.equal(idDeArchivo({}), null); assert.equal(idDeArchivo(undefined), null); assert.equal(idDeArchivo({ document: {} }), null, 'sin file_id: error (no un falso éxito)');
assert.ok(wk.includes("console.error('Telegram rechazó el archivo:'"), 'el motivo real queda en los registros de Cloudflare'); assert.ok(!/json\(\{[^}]*description/.test(wk), 'y NUNCA se devuelve al navegador la descripción interna de Telegram');
console.log('OK 4) Worker: file_id desde document, video, animation o video_note; el motivo del fallo se registra pero no se expone');

// ===== 5) Despliegue: service worker, cabeceras, og:image =====
assert.ok(/\/sw\.js\s*\n\s*Cache-Control:\s*no-cache/.test(leer('_headers')), 'sw.js nunca se queda guardado por el navegador (si no, tarda en enterarse de las versiones nuevas)');
assert.ok(js.includes("'serviceWorker' in navigator") && js.includes("register('sw.js')"), 'el sitio registra el service worker (solo si el navegador lo soporta)');
const nucleo = [...leer('sw.js').match(/const NUCLEO = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((x) => x !== './'); const faltan = nucleo.filter((f) => !fs.existsSync(RAIZ + f)); assert.deepEqual(faltan, [], 'todo lo que el service worker guarda existe en el proyecto');
assert.ok(!html.includes('dey2109.github.io') && html.includes('https://pollita-f.netlify.app/img/preview.png'), 'la imagen para compartir enlaces apunta al sitio actual');
assert.ok(leer('sw.js').includes("k.startsWith('pf-')"), 'solo borra SUS copias viejas');
console.log('OK 5) despliegue: sw.js sin caché, el núcleo existe, y og:image apunta a Netlify');
console.log('TODAS LAS PRUEBAS DE PESO, PRIVACIDAD Y WORKER PASARON'); process.exit(0);
