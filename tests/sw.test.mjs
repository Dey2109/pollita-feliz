// Prueba del SERVICE WORKER (sw.js) con un navegador de mentira: node tests/sw.test.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
const RAIZ = new URL('..', import.meta.url).pathname; const codigo = fs.readFileSync(RAIZ + 'sw.js', 'utf8');
const ORIGEN = 'https://pollita-f.netlify.app';

function crear({ existentes = ['./', 'index.html', 'css/style.css', 'js/script.js', 'js/cripto.js', 'js/i18n.js', 'manifest.webmanifest', 'img/favicon.svg', 'img/icon-192.png', 'img/icon-512.png'] } = {}) {
  const eventos = {}, almacen = new Map(), red = { activa: true, cuerpos: {}, llamadas: [] };
  const clave = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGEN + '/').href;
  const fetchFalso = async (r) => { const u = clave(r); red.llamadas.push(u); if (!red.activa) throw new TypeError('sin conexión');
    const ruta = u.replace(ORIGEN + '/', '') || './'; const ok = existentes.includes(ruta) || red.cuerpos[ruta] !== undefined; const resp = ok ? new Response(red.cuerpos[ruta] ?? 'nuevo:' + ruta, { status: 200 }) : new Response('no', { status: 404 }); Object.defineProperty(resp, 'type', { value: 'basic' }); return resp; }; // un fetch del mismo sitio devuelve type "basic" en un navegador real
  const caches = {
    open: async (n) => { if (!almacen.has(n)) almacen.set(n, new Map()); const m = almacen.get(n);
      return { add: async (u) => { const r = await fetchFalso(u); if (!r.ok) throw new Error('404'); m.set(clave(u), r); }, put: async (req, r) => { m.set(clave(req), r); } }; },
    keys: async () => [...almacen.keys()], delete: async (n) => almacen.delete(n),
    match: async (req) => { for (const m of almacen.values()) if (m.has(clave(req))) return m.get(clave(req)).clone(); return undefined; } };
  const self_ = { location: new URL(ORIGEN + '/'), addEventListener: (n, f) => { eventos[n] = f; }, skipWaiting: async () => { self_.saltado = true; }, clients: { claim: async () => { self_.reclamado = true; } } };
  new Function('self', 'caches', 'fetch', 'Response', 'URL', codigo)(self_, caches, fetchFalso, Response, URL);
  const disparar = async (nombre, extra = {}) => { let promesa = null, respondida = false; const e = { ...extra, waitUntil: (p) => { promesa = p; }, respondWith: (p) => { respondida = true; promesa = p; } }; eventos[nombre](e); return { respondida, valor: promesa ? await promesa : undefined }; };
  return { self_, almacen, red, disparar };
}
const peticion = (url, { method = 'GET', mode = 'no-cors' } = {}) => ({ url: url.startsWith('http') ? url : ORIGEN + '/' + url, method, mode });
const texto = async (r) => (await r).text?.() ?? '';

// 1) instalar: guarda el núcleo (aunque falte alguno) y se activa de inmediato
let sw = crear({ existentes: ['./', 'index.html', 'js/script.js'] }); await sw.disparar('install');
const guardado = [...sw.almacen.get('pf-v1.0.2-beta').keys()].map((u) => u.replace(ORIGEN + '/', '')); assert.deepEqual(guardado.sort(), ['', 'index.html', 'js/script.js'].sort(), 'guarda lo que existe y NO se cae por lo que falta'); assert.equal(sw.self_.saltado, true, 'se activa sin esperar');
console.log('OK 1) instalar: guarda el núcleo (tolerante a archivos faltantes) y se activa al instante');

// 2) activar: borra copias de versiones viejas, respeta otras cosas y toma el control
sw = crear(); sw.almacen.set('pf-v1.0.1-beta', new Map()); sw.almacen.set('otra-app-cache', new Map()); await sw.disparar('install'); await sw.disparar('activate');
assert.equal(sw.almacen.has('pf-v1.0.1-beta'), false, 'borra la copia de la versión anterior'); assert.equal(sw.almacen.has('otra-app-cache'), true, 'no toca caches que no son suyas'); assert.equal(sw.almacen.has('pf-v1.0.2-beta'), true); assert.equal(sw.self_.reclamado, true);
console.log('OK 2) activar: limpia versiones viejas, respeta lo ajeno y toma el control');

// 3) peticiones que NO debe tocar
sw = crear(); await sw.disparar('install');
assert.equal((await sw.disparar('fetch', { request: peticion('index.html', { method: 'POST' }) })).respondida, false, 'las escrituras (POST) pasan directo');
for (const ajena of ['https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js', 'https://pollita-feliz.josedavid7142.workers.dev/file/abc', 'https://fonts.googleapis.com/css2?family=Inter', 'https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen']) assert.equal((await sw.disparar('fetch', { request: peticion(ajena) })).respondida, false, 'Firebase, el Worker y las fuentes no se tocan: ' + ajena);
console.log('OK 3) no toca escrituras ni nada de otros dominios (Firebase, Worker, fuentes)');

// 4) RED PRIMERO: con conexión, siempre la versión nueva (y la copia se actualiza)
sw = crear(); await sw.disparar('install'); sw.red.cuerpos['js/script.js'] = 'VERSION NUEVA';
const r4 = await sw.disparar('fetch', { request: peticion('js/script.js') }); assert.equal(r4.respondida, true); assert.equal(await r4.valor.text(), 'VERSION NUEVA', 'con conexión se sirve la versión nueva, nunca la guardada');
await new Promise((r) => setTimeout(r, 20)); assert.equal(await sw.almacen.get('pf-v1.0.2-beta').get(ORIGEN + '/js/script.js').clone().text(), 'VERSION NUEVA', 'y la copia guardada se actualiza');
console.log('OK 4) red primero: con conexión nunca se queda en la versión vieja');

// 5) sin conexión: usa la copia; para navegar, el inicio; lo desconocido falla limpio
sw.red.activa = false;
const r5 = await sw.disparar('fetch', { request: peticion('js/script.js') }); assert.equal(await r5.valor.text(), 'VERSION NUEVA', 'sin conexión sirve la copia guardada');
const r5b = await sw.disparar('fetch', { request: peticion('una/ruta/rara', { mode: 'navigate' }) }); assert.match(await r5b.valor.text(), /^nuevo:index\.html$|^nuevo:\.\/$/, 'navegar sin conexión muestra el inicio guardado');
const r5c = await sw.disparar('fetch', { request: peticion('algo/que/nunca/se/guardo.png') }); assert.equal(r5c.valor.type, 'error', 'un recurso nunca guardado falla limpio (no se queda colgado)');
console.log('OK 5) sin conexión: copia guardada, inicio al navegar y fallo limpio para lo desconocido');

// 6) no guarda respuestas de error
sw = crear(); await sw.disparar('install'); const r6 = await sw.disparar('fetch', { request: peticion('no-existe.html') }); assert.equal(r6.valor.status, 404); await new Promise((r) => setTimeout(r, 20));
assert.equal(sw.almacen.get('pf-v1.0.2-beta').has(ORIGEN + '/no-existe.html'), false, 'un 404 no se guarda como si fuera una página buena');
console.log('OK 6) los errores 404 no se guardan');
console.log('TODAS LAS PRUEBAS DEL SERVICE WORKER PASARON'); process.exit(0);
