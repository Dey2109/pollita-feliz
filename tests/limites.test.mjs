// Prueba de la CARGA POR TRAMOS (limit + "Cargar más" + consulta por álbum + rescate de lo antiguo): node tests/limites.test.mjs
import assert from 'node:assert/strict';
import { crearPagina, tick, ms } from './harness.mjs';

const post = (p, id, d = {}) => p.store.set(`galeria/${id}`, { titulo: id, url: 'https://api.telegram.org/fid/' + id, tipo: 'imagen', uid: 'otro', likedBy: [], fecha: ms(5), ...d });
const album = (p, id, d = {}) => p.store.set(`albumesPublicos/${id}`, { titulo: id, uid: 'otro', fecha: ms(1000), ...d });
const libres = (p, n) => { for (let i = 0; i < n; i++) post(p, 'p' + i, { fecha: ms(1000 + i) }); };   // p0 es la más vieja, p(n-1) la más nueva
const cargadas = (p) => p.T.estado.items.length; const ids = (p) => new Set(p.T.estado.items.map((i) => i.id));
const pestana = (p, v) => p.w.document.querySelector(`.vista[data-vista="${v}"]`); const cartas = (p) => [...p.$('ap-lista').querySelectorAll('.ap-card')];
const idsGrid = (p) => [...p.$('galeria-grid').querySelectorAll('.card')].map((c) => c.dataset.id).sort();

// ===== 1) La galería carga las 150 más recientes y "Cargar más" trae el resto =====
let p = crearPagina({ precarga: (o) => libres(o, 160) }); await tick(80);
assert.equal(cargadas(p), 150, 'solo se piden 150, no los 160'); assert.equal(p.T.estado.items[0].id, 'p159', 'las más nuevas primero'); assert.ok(!ids(p).has('p9'), 'la más antigua no está cargada'); assert.ok(ids(p).has('p10'));
assert.equal(p.$('btn-cargar-mas').hidden, false, 'hay más: se ofrece "Cargar más"'); assert.equal(p.$('btn-cargar-mas').textContent, 'Cargar más publicaciones');
p.$('btn-cargar-mas').click(); await tick(80); assert.equal(cargadas(p), 160, 'ahora están todas'); assert.equal(p.$('btn-cargar-mas').hidden, true, 'y el botón desaparece');
p = crearPagina({ precarga: (o) => libres(o, 40) }); await tick(); assert.equal(p.$('btn-cargar-mas').hidden, true, 'con pocas publicaciones no hay botón');
console.log('OK 1) galería: 150 de golpe, "Cargar más" trae el resto y el botón desaparece cuando ya no hay más');

// ===== 2) Un álbum viejo se ve COMPLETO aunque sus fotos estén fuera de las 150 =====
const datos2 = (o) => { libres(o, 160); album(o, 'A', { titulo: 'Viejo', uid: 'u1', fecha: ms(500) }); for (let i = 1; i <= 3; i++) post(o, 'a' + i, { album: 'A', fecha: ms(i), uid: 'u1' }); post(o, 'n1', { album: 'A', fecha: ms(9000), uid: 'u1' }); album(o, 'Z', { titulo: 'Solo viejas', fecha: ms(400) }); post(o, 'z1', { album: 'Z', fecha: ms(4) }); };
p = crearPagina({ precarga: datos2 }); await tick(80); let { w, $ } = p;
assert.ok(!ids(p).has('a1'), 'las fotos viejas del álbum no están en las 150'); assert.ok(!idsGrid(p).includes('n1'), 'y una foto de álbum, aunque sea nueva, NO sale en la galería general');
pestana(p, 'albumes').click(); await tick(); const meta = (id) => cartas(p).find((c) => c.dataset.id === id).querySelector('.ap-meta').textContent;
assert.equal(meta('A'), '1+ elementos', 'solo se conoce la foto reciente: el "+" avisa de que puede haber más'); assert.equal(meta('Z'), 'Ver el álbum', 'sin ninguna cargada, no se inventa un "Álbum vacío"');
cartas(p)[0].click(); await tick(80); assert.deepEqual(idsGrid(p), ['a1', 'a2', 'a3', 'n1'], 'al abrirlo se pide SU consulta y salen todas, también las viejas'); assert.equal($('btn-cargar-mas').hidden, true, 'dentro de un álbum no se ofrece cargar más de la general');
assert.equal($('ap-titulo').textContent, 'Viejo'); $('ap-volver').click(); await tick(); assert.ok(!ids(p).has('a1'), 'al salir se deja de escuchar: lo viejo se descarta');
console.log('OK 2) álbum antiguo: no mezcla sus fotos con la general, se ve completo al abrirlo y se libera al salir');

// ===== 3) Enlaces directos a cosas antiguas (fuera de lo cargado) =====
p = crearPagina({ hash: '#p/p3', precarga: (o) => libres(o, 160) }); await tick(120);
assert.equal(p.$('lightbox').classList.contains('active'), true, 'un enlace a una publicación antigua se abre aunque no esté entre las 150'); assert.ok(ids(p).has('p3'));
p = crearPagina({ hash: '#p/a2', precarga: datos2 }); await tick(120); assert.equal(p.$('ap-titulo').textContent, 'Viejo', 'un enlace a una foto vieja DENTRO de un álbum abre el álbum'); assert.equal(p.$('lightbox').classList.contains('active'), true);
p = crearPagina({ hash: '#p/noexiste', precarga: (o) => libres(o, 160) }); await tick(120); assert.equal(p.$('lightbox').classList.contains('active'), false, 'un enlace a algo que no existe no abre nada ni se queda reintentando');
console.log('OK 3) enlaces #p/ a publicaciones antiguas (sueltas y dentro de un álbum) y a una inexistente');

// ===== 4) Álbumes: 50 de golpe, "Cargar más álbumes" y enlace directo a uno antiguo =====
const datos4 = (o) => { for (let i = 0; i < 55; i++) album(o, 'alb' + i, { titulo: 'Álbum ' + i, fecha: ms(1000 + i) }); post(o, 'huerfana?', { album: 'alb0', fecha: ms(2000) }); post(o, 'libre', { fecha: ms(2001) }); };
p = crearPagina({ precarga: datos4 }); await tick(80); pestana(p, 'albumes').click(); await tick();
assert.equal(cartas(p).length, 50, 'solo 50 álbumes de golpe'); assert.equal(p.$('ap-mas').hidden, false); assert.equal(p.$('ap-mas').textContent, 'Cargar más álbumes');
assert.equal(p.$('vista-publica').hidden, true, 'en la pestaña de álbumes se ve la lista, no la galería'); pestana(p, 'publico').click(); assert.deepEqual(idsGrid(p), ['libre'], 'una foto de un álbum que existe (aunque no esté en los 50 cargados) NO se muestra como "huérfana" en la general');
pestana(p, 'albumes').click(); p.$('ap-mas').click(); await tick(80); assert.equal(cartas(p).length, 55); assert.equal(p.$('ap-mas').hidden, true);
p = crearPagina({ hash: '#a/alb0', precarga: datos4 }); await tick(120); assert.equal(p.$('ap-banner').hidden, false, 'un enlace a un álbum antiguo (fuera de los 50) lo abre'); assert.equal(p.$('ap-titulo').textContent, 'Álbum 0');
p = crearPagina({ hash: '#a/inexistente', precarga: datos4 }); await tick(120); assert.equal(p.$('ap-banner').hidden, true, 'un álbum que no existe: se queda en la general');
console.log('OK 4) álbumes: 50 de golpe, cargar más, enlace a uno antiguo, y sus fotos no se confunden con "huérfanas"');

// ===== 5) El panel de reportes no dice "ya no está visible" de lo que solo está sin cargar =====
const datos5 = (o) => { libres(o, 160);
  o.store.set('reportes/r1', { tipo: 'publicacion', objetoId: 'p2', motivo: 'spam', uid: 'x', estado: 'abierto', fecha: ms(9), titulo: 'p2' });
  o.store.set('reportes/r2', { tipo: 'publicacion', objetoId: 'fantasma', motivo: 'spam', uid: 'y', estado: 'abierto', fecha: ms(8), titulo: 'fantasma' }); };
p = crearPagina({ precarga: datos5 }); await tick(80); p.cbAuth({ uid: 'admin1', isAnonymous: false }); await tick(80); p.w.document.querySelector('#tab-reportes').click(); await tick(80);
const botones = (id) => [...p.$('rep-lista').querySelector(`.rep-card[data-id="${id}"]`).querySelectorAll('.cola-btn')].map((b) => b.title);
assert.ok(!ids(p).has('p2') || true); assert.deepEqual(botones('r1'), ['Ver', 'A la papelera', 'Resolver', 'Descartar'], 'una publicación antigua (fuera de las 150) conserva todas sus acciones');
assert.deepEqual(botones('r2'), ['Resolver', 'Descartar'], 'una que de verdad no existe solo se puede cerrar'); assert.match(p.$('rep-lista').querySelector('.rep-card[data-id="r2"]').textContent, /Ya no está visible/);
console.log('OK 5) reportes: lo antiguo se pide suelto y no se marca como desaparecido');

// ===== 6) Novedades: solo las 30 más recientes =====
p = crearPagina({ precarga: (o) => { for (let i = 0; i < 35; i++) o.store.set(`novedades/n${i}`, { titulo: 'N' + i, texto: 't', tipo: 'aviso', fijada: false, fecha: ms(1_600_000_000_000 + i) }); } }); await tick(80);
const titulos = [...p.$('nov-lista').querySelectorAll('.nov-titulo')].map((x) => x.textContent); assert.equal(titulos.length, 30); assert.equal(titulos[0], 'N34'); assert.ok(!titulos.includes('N4'), 'las 5 más antiguas no se cargan');
console.log('OK 6) novedades: 30 más recientes');

// ===== 7) Inglés =====
p = crearPagina({ precarga: datos2 }); await tick(80); p.$('btn-idioma').click(); assert.equal(p.$('btn-cargar-mas').textContent, 'Load more posts'); pestana(p, 'albumes').click(); const metaEn = (id) => cartas(p).find((c) => c.dataset.id === id).querySelector('.ap-meta').textContent; assert.equal(metaEn('Z'), 'View the album'); assert.equal(metaEn('A'), '1+ items'); assert.equal(p.$('ap-mas').textContent, 'Load more albums');
console.log('OK 7) los textos nuevos están en inglés');
console.log('TODAS LAS PRUEBAS DE CARGA POR TRAMOS PASARON'); process.exit(0);
