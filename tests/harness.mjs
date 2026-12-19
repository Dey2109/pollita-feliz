// =====================================================================
// tests/harness.mjs — un "navegador de mentira" para probar la página sin Internet ni Firebase.
// Carga index.html + los scripts en jsdom y sustituye Firestore por una base de datos en memoria que responde como la real
// (siempre DESPUÉS de registrar el oyente, nunca al instante). Las reglas de seguridad NO se simulan: eso se prueba con el Emulador de Firebase.
// =====================================================================
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { JSDOM } from 'jsdom';

const RAIZ = new URL('..', import.meta.url).pathname;
const leer = (f) => fs.readFileSync(RAIZ + f, 'utf8');
export const html = leer('index.html');
// Los módulos (import/export) se unen en un solo texto para ejecutarlo dentro de la ventana simulada.
export const codigo = leer('js/cripto.js').replace(/^export /gm, '') + '\n' + leer('js/i18n.js').replace(/^export /gm, '') + '\n'
  + leer('js/script.js').replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
export const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
export const ms = (t) => ({ toMillis: () => t }); // un "Timestamp" de Firestore

export function crearPagina({ idioma = 'es', hash = '', retrasarAlbumes = false, precarga = null } = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://dey2109.github.io/pollita-feliz/' + hash, pretendToBeVisual: true });
  const w = dom.window; w.localStorage.setItem('pf_tutorial', '1'); w.localStorage.setItem('pf_idioma', idioma);
  const o = { w, store: new Map(), oyentes: [], pendientes: [], reloj: 1_700_000_000_000, n: 0, cbAuth: null };
  const hijos = (path) => [...o.store].filter(([p]) => p.startsWith(path + '/') && !p.slice(path.length + 1).includes('/'));
  // Una consulta = colección + restricciones (orderBy / where / limit), igual que en Firestore. Solo se simula where "==".
  const snap = (q) => { let arr = hijos(q.path).map(([p, d]) => ({ id: p.split('/').pop(), data: () => ({ ...d }) })); const r = q.r || [];
    for (const x of r.filter((x) => x.t === 'where')) arr = arr.filter((d) => d.data()[x.field] === x.v);
    const ob = r.find((x) => x.t === 'orderBy'); if (ob) { const dir = ob.dir === 'desc' ? -1 : 1, t = (d) => d.data()[ob.field]?.toMillis?.() ?? 0; arr.sort((a, b) => dir * (t(a) - t(b))); }
    const lim = r.find((x) => x.t === 'limit'); if (lim) arr = arr.slice(0, lim.n);
    return { docs: arr, size: arr.length }; };
  o.avisar = () => o.oyentes.forEach((x) => x.cb(snap(x.q)));
  o.liberarAlbumes = () => { o.pendientes.forEach((x) => { o.oyentes.push(x); x.cb(snap(x.q)); }); o.pendientes = []; };
  const sello = () => { const t = (o.reloj += 1000); return { toMillis: () => t }; }; // serverTimestamp(): una hora que sube siempre
  const resolver = (d) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v && v.__ts ? sello() : v]));
  Object.assign(w, {
    db: {}, auth: { currentUser: { getIdToken: async () => 'tok' } }, WORKER_URL: 'https://w.dev/',
    collection: (db, ...seg) => ({ isCol: true, path: seg.join('/') }),
    doc: (a, ...seg) => (a?.isCol && !seg.length ? { path: `${a.path}/auto${++o.n}`, id: `auto${o.n}` } : { path: seg.join('/'), id: seg.at(-1) }),
    query: (c, ...r) => ({ ...c, r }), orderBy: (field, dir) => ({ t: 'orderBy', field, dir }), limit: (n) => ({ t: 'limit', n }), where: (field, op, v) => ({ t: 'where', field, op, v }), serverTimestamp: () => ({ __ts: true }), deleteField: () => 'DEL',
    updateDoc: async (ref, d) => { const act = { ...(o.store.get(ref.path) || {}) }; // acepta rutas con punto ("reac.uid") como Firestore: cambia solo esa entrada del mapa
      for (const [k, v] of Object.entries(d)) { const [a, b] = k.split('.'); if (b === undefined) { if (v === 'DEL') delete act[k]; else act[k] = v; } else { act[a] = { ...(act[a] || {}) }; if (v === 'DEL') delete act[a][b]; else act[a][b] = v; } }
      o.store.set(ref.path, act); o.avisar(); },
    deleteDoc: async (ref) => { o.store.delete(ref.path); o.avisar(); },
    arrayUnion: (u) => u, arrayRemove: (u) => u, getDoc: async (ref) => ({ exists: () => o.store.has(ref.path), data: () => ({ ...o.store.get(ref.path) }), id: ref.id }),
    writeBatch: () => { const ops = []; return {
      set: (ref, d) => ops.push(() => o.store.set(ref.path, resolver(d))),
      update: (ref, d) => ops.push(() => o.store.set(ref.path, { ...(o.store.get(ref.path) || {}), ...d })),
      delete: (ref) => ops.push(() => o.store.delete(ref.path)),
      commit: async () => { ops.forEach((f) => f()); o.avisar(); } }; },
    onSnapshot: (q, cb) => { const x = { q, cb };
      if (retrasarAlbumes && q.path === 'albumesPublicos') { o.pendientes.push(x); return () => { o.oyentes = o.oyentes.filter((y) => y !== x); }; }
      o.oyentes.push(x); queueMicrotask(() => { if (o.oyentes.includes(x)) cb(snap(q)); }); return () => { o.oyentes = o.oyentes.filter((y) => y !== x); }; },
    onAuthStateChanged: (a, cb) => { o.cbAuth = cb; }, signInAnonymously: async () => {}, signInWithEmailAndPassword: async () => {}, signOut: async () => {},
    IntersectionObserver: class { observe() {} unobserve() {} }, matchMedia: () => ({ matches: false }), CSS: { escape: (s) => s }, TextEncoder, TextDecoder,
  });
  Object.defineProperty(w, 'crypto', { value: webcrypto, configurable: true, writable: true });
  const st = w.setTimeout.bind(w); w.setTimeout = (fn, t, ...a) => st(fn, t > 1000 ? 0 : t, ...a); // las esperas largas (anti-spam de 3,5 s) no frenan la prueba
  if (precarga) precarga(o);
  w.eval(codigo + '\nwindow.__t = { estado, tx };');
  o.$ = (id) => w.document.getElementById(id); o.T = w.__t;
  o.cbAuth({ uid: 'u1', isAnonymous: true });
  o.toasts = () => [...o.$('toast-container').querySelectorAll('.toast-message')].map((x) => x.textContent);
  return o;
}
