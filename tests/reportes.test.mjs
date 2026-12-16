// Prueba de REPORTES (botón, panel del admin y reglas): node tests/reportes.test.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { crearPagina, tick, ms } from './harness.mjs';
const RAIZ = new URL('..', import.meta.url).pathname; const leer = (f) => fs.readFileSync(RAIZ + f, 'utf8');

const post = (p, id, d = {}) => p.store.set(`galeria/${id}`, { titulo: id, url: 'https://api.telegram.org/fid/' + id, tipo: 'imagen', uid: 'otro', likedBy: [], fecha: ms(5), ...d });
const rep = (p, id, d = {}) => p.store.set(`reportes/${id}`, { tipo: 'publicacion', objetoId: 'x', motivo: 'spam', uid: 'r1', estado: 'abierto', fecha: ms(1000), titulo: 'x', ...d });
const tarj = (p, id) => p.$('galeria-grid').querySelector(`[data-id="${id}"]`);
const enviar = async (p, form) => { p.$(form).dispatchEvent(new p.w.Event('submit', { cancelable: true })); await tick(60); };
const eligeMotivo = (p, v) => { p.w.document.querySelector(`#form-reporte input[value="${v}"]`).click(); };

// ===== 1) Reportar una publicación =====
let p = crearPagina({ precarga: (o) => { post(o, 'ajena'); post(o, 'mia', { uid: 'u1' }); } }); await tick(); let { w, $ } = p;
assert.ok(tarj(p, 'ajena').querySelector('.card-btn.report'), 'se puede reportar lo ajeno'); assert.equal(tarj(p, 'mia').querySelector('.card-btn.report'), null, 'no se reporta lo propio');
assert.equal(tarj(p, 'ajena').querySelector('.card-btn.report').title, 'Reportar');
tarj(p, 'ajena').querySelector('.card-btn.report').click(); assert.equal($('reporte-modal').classList.contains('active'), true); assert.equal($('reporte-objeto').textContent, 'ajena');
await enviar(p, 'form-reporte'); assert.equal($('reporte-error').textContent, 'Elige un motivo'); assert.equal([...p.store.keys()].some((k) => k.startsWith('reportes/')), false, 'sin motivo no se guarda');
eligeMotivo(p, 'menores'); $('reporte-detalle').value = ' aparece un niño '; await enviar(p, 'form-reporte');
const r1 = p.store.get('reportes/publicacion_ajena_u1'); assert.ok(r1, 'el id del documento es tipo_objeto_uid: un reporte por persona y contenido');
assert.deepEqual(Object.keys(r1).sort(), ['detalle', 'estado', 'fecha', 'motivo', 'objetoId', 'tipo', 'titulo', 'uid'], 'solo los campos que las reglas permiten'); assert.equal(r1.estado, 'abierto'); assert.equal(r1.motivo, 'menores'); assert.equal(r1.detalle, 'aparece un niño'); assert.equal(r1.uid, 'u1');
assert.ok(p.store.has('limites/u1'), 'marca el ritmo anti-spam'); assert.ok(p.toasts().includes('Reporte enviado. Gracias por ayudar a cuidar el sitio.')); assert.equal($('reporte-modal').classList.contains('active'), false);
tarj(p, 'ajena').querySelector('.card-btn.report').click(); assert.equal($('reporte-modal').classList.contains('active'), false, 'no se abre otra vez'); assert.ok(p.toasts().includes('Ya reportaste esto. Gracias'));
assert.deepEqual(JSON.parse(w.localStorage.getItem('pf_reportes')), ['publicacion_ajena']);
console.log('OK 1) reportar una publicación: botón solo en lo ajeno, motivo obligatorio, id único por persona, campos exactos y no se repite');

// ===== 2) Reportar un comentario y un álbum =====
p = crearPagina({ precarga: (o) => { post(o, 'f1', { uid: 'u1' }); o.store.set('galeria/f1/comentarios/c1', { texto: 'ofensivo', uid: 'otro', fecha: ms(1) }); o.store.set('galeria/f1/comentarios/c2', { texto: 'mío', uid: 'u1', fecha: ms(2) });
  o.store.set('albumesPublicos/A', { titulo: 'Ajeno', uid: 'otro', fecha: ms(1) }); o.store.set('albumesPublicos/B', { titulo: 'Mío', uid: 'u1', fecha: ms(2) }); } }); await tick(); ({ w, $ } = p);
tarj(p, 'f1').querySelector('.card-btn.comment').click(); await tick();
const lis = () => [...$('coment-lista').querySelectorAll('.coment')];
assert.ok(lis()[0].querySelector('.cola-btn[title="Reportar"]'), 'se reporta el comentario ajeno'); assert.equal(lis()[1].querySelector('.cola-btn[title="Reportar"]'), null, 'y no el propio');
lis()[0].querySelector('.cola-btn[title="Reportar"]').click(); eligeMotivo(p, 'acoso'); await enviar(p, 'form-reporte');
const rc = p.store.get('reportes/comentario_c1_u1'); assert.equal(rc.padreId, 'f1', 'el reporte del comentario recuerda su publicación'); assert.equal(rc.titulo, 'ofensivo'); assert.equal(rc.tipo, 'comentario');
$('coment-cerrar').click(); w.document.querySelector('.vista[data-vista="albumes"]').click();
w.document.querySelector('.ap-card[data-id="B"]').click(); assert.equal($('ap-reportar').hidden, true, 'en un álbum propio no hay botón de reportar');
$('ap-volver').click(); w.document.querySelector('.ap-card[data-id="A"]').click(); assert.equal($('ap-reportar').hidden, false); $('ap-reportar').click(); eligeMotivo(p, 'copyright'); $('reporte-detalle').value = 'es mi foto'; await enviar(p, 'form-reporte');
assert.equal(p.store.get('reportes/album_A_u1').tipo, 'album');
console.log('OK 2) reportar comentarios (con su publicación) y álbumes ajenos; lo propio no se reporta');

// ===== 3) Panel del admin =====
p = crearPagina({ precarga: (o) => { post(o, 'p1', { titulo: 'Foto 1' }); post(o, 'p2');
  o.store.set('galeria/p1/comentarios/c9', { texto: 'malo', uid: 'x', fecha: ms(1) }); o.store.set('albumesPublicos/A', { titulo: 'Álbum malo', uid: 'otro', fecha: ms(1) });
  rep(o, 'r1', { objetoId: 'p1', motivo: 'spam', fecha: ms(5000), titulo: 'Foto 1' }); rep(o, 'r2', { objetoId: 'p1', motivo: 'spam', uid: 'r2', fecha: ms(6000), titulo: 'Foto 1' });
  rep(o, 'r3', { objetoId: 'p2', motivo: 'menores', uid: 'r3', fecha: ms(1000), titulo: 'p2', detalle: '<img src=x onerror=alert(1)>' });
  rep(o, 'r4', { tipo: 'comentario', objetoId: 'c9', padreId: 'p1', motivo: 'acoso', uid: 'r4', fecha: ms(7000), titulo: 'malo' }); rep(o, 'r5', { tipo: 'album', objetoId: 'A', motivo: 'ilegal', uid: 'r5', fecha: ms(8000), titulo: 'Álbum malo' });
  rep(o, 'r6', { objetoId: 'fantasma', motivo: 'otro', uid: 'r6', fecha: ms(9000), titulo: 'ya no existe' }); rep(o, 'r7', { objetoId: 'p2', estado: 'resuelto', uid: 'r7', fecha: ms(100), titulo: 'p2' }); } }); await tick(); ({ w, $ } = p);
assert.equal($('tab-reportes').hidden, true, 'un visitante no ve la pestaña'); assert.equal(p.oyentes.some((x) => x.q.path === 'reportes'), false, 'y ni siquiera escucha los reportes');
p.cbAuth({ uid: 'admin1', isAnonymous: false }); await tick(); assert.equal($('tab-reportes').hidden, false); assert.equal($('reportes-n').textContent, '6', 'la pestaña cuenta los abiertos'); assert.equal($('reportes-n').hidden, false);
w.document.querySelector('#tab-reportes').click(); assert.equal($('vista-reportes').hidden, false);
const tarjs = () => [...$('rep-lista').querySelectorAll('.rep-card')]; const ids = () => tarjs().map((c) => c.dataset.id);
assert.deepEqual(ids().slice(0, 2), ['r5', 'r3'], 'primero los urgentes (ilegal y menores), el más nuevo antes'); assert.deepEqual(ids().slice(2), ['r6', 'r4', 'r2', 'r1']);
assert.ok(tarjs()[0].classList.contains('urgente')); assert.equal(tarjs().find((c) => c.dataset.id === 'r7'), undefined, 'los cerrados no salen por defecto');
const c3 = tarjs()[1]; assert.equal(c3.querySelector('.rep-detalle').textContent, '<img src=x onerror=alert(1)>'); assert.equal(c3.querySelector('img'), null, 'el texto de un reporte no se interpreta como HTML');
assert.match(tarjs().find((c) => c.dataset.id === 'r2').textContent, /2 reportes de este contenido/);
const botones = (id) => [...tarjs().find((c) => c.dataset.id === id).querySelectorAll('.cola-btn')].map((b) => b.title);
assert.deepEqual(botones('r6'), ['Resolver', 'Descartar'], 'si ya no existe, solo se puede cerrar'); assert.match(tarjs().find((c) => c.dataset.id === 'r6').textContent, /Ya no está visible/);
assert.deepEqual(botones('r1'), ['Ver', 'A la papelera', 'Resolver', 'Descartar']); assert.deepEqual(botones('r4'), ['Eliminar comentario', 'Resolver', 'Descartar']); assert.deepEqual(botones('r5'), ['Ver', 'Eliminar álbum', 'Resolver', 'Descartar']);
$('rep-filtro').value = 'todos'; $('rep-filtro').dispatchEvent(new w.Event('change')); assert.ok(ids().includes('r7'), 'con "Todos" salen también los cerrados'); $('rep-filtro').value = 'abiertos'; $('rep-filtro').dispatchEvent(new w.Event('change'));
console.log('OK 3a) panel: solo admin, urgentes primero, conteo, texto inerte, botones según lo que exista');
// acciones
tarjs().find((c) => c.dataset.id === 'r1').querySelector('.cola-btn[title="A la papelera"]').click(); await tick(60);
assert.equal(p.store.get('galeria/p1').borrado, true, 'manda la publicación a la papelera'); assert.equal(p.store.get('reportes/r1').estado, 'resuelto'); assert.equal(p.store.get('reportes/r2').estado, 'resuelto', 'y cierra TODOS los reportes de ese contenido');
tarjs().find((c) => c.dataset.id === 'r4').querySelector('.cola-btn[title="Eliminar comentario"]').click(); await tick(60); assert.equal(p.store.has('galeria/p1/comentarios/c9'), false); assert.equal(p.store.get('reportes/r4').estado, 'resuelto');
tarjs().find((c) => c.dataset.id === 'r5').querySelector('.cola-btn[title="Eliminar álbum"]').click(); await tick(); $('confirm-modal-ok').click(); await tick(100); assert.equal(p.store.has('albumesPublicos/A'), false); assert.equal(p.store.get('reportes/r5').estado, 'resuelto');
tarjs().find((c) => c.dataset.id === 'r3').querySelector('.cola-btn[title="Descartar"]').click(); await tick(60); assert.equal(p.store.get('reportes/r3').estado, 'descartado');
tarjs().find((c) => c.dataset.id === 'r6').querySelector('.cola-btn[title="Resolver"]').click(); await tick(60); assert.equal(p.store.get('reportes/r6').estado, 'resuelto'); assert.deepEqual(ids(), [], 'no queda nada abierto'); assert.equal($('rep-vacio').hidden, false); assert.equal($('reportes-n').hidden, true);
console.log('OK 3b) acciones: papelera, eliminar comentario, eliminar álbum, descartar y resolver (cierran todos los reportes del contenido)');
p.cbAuth({ uid: 'u1', isAnonymous: true }); await tick(); assert.equal($('tab-reportes').hidden, true, 'al salir del modo admin la pestaña desaparece'); assert.equal($('vista-reportes').hidden, true); assert.equal(p.oyentes.some((x) => x.q.path === 'reportes'), false, 'y se deja de escuchar');
console.log('OK 3c) al salir de admin se oculta el panel y se deja de leer reportes');

// ===== 7) Reglas =====
const reglas = leer('backend/firestore.rules'); const bloque = reglas.slice(reglas.indexOf('match /reportes/{rid}'), reglas.indexOf('// ---------- Álbumes públicos'));
assert.ok(/allow read: if esAdmin\(\)/.test(bloque), 'solo el admin lee los reportes'); assert.ok(bloque.includes("rid == request.resource.data.tipo + '_' + request.resource.data.objetoId + '_' + request.auth.uid"), 'un reporte por persona y contenido'); assert.ok(bloque.includes('limiteOk()'));
assert.ok(/allow update: if esAdmin\(\)[\s\S]*affectedKeys\(\)\.hasOnly\(\['estado'\]\)/.test(bloque), 'el admin solo cambia el estado'); assert.ok(/allow delete: if esAdmin\(\)/.test(bloque));
// Se quitan los comentarios (// ...) respetando los textos entre comillas, para contar solo las llaves y paréntesis que son código.
const sinComentarios = reglas.split('\n').map((l) => { let q = null, o = ''; for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { o += c; if (c === q) q = null; } else if (c === "'" || c === '"') { q = c; o += c; } else if (l.startsWith('//', i)) break; else o += c; } return o; }).join('\n');
const cuenta = (c) => sinComentarios.split(c).length - 1; assert.equal(cuenta('{'), cuenta('}'), 'llaves balanceadas'); assert.equal(cuenta('('), cuenta(')'), 'paréntesis balanceados'); assert.equal(cuenta('['), cuenta(']'), 'corchetes balanceados');
console.log('OK 7) reglas de reportes: lectura solo admin, un reporte por persona y contenido, ritmo anti-spam');
console.log('TODAS LAS PRUEBAS DE REPORTES PASARON'); process.exit(0);
