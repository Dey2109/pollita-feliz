// Prueba de los ÁLBUMES PÚBLICOS: node tests/albumes-publicos.test.mjs
import assert from 'node:assert/strict';
import { crearPagina, tick, ms } from './harness.mjs';

const album = (p, id, d = {}) => p.store.set(`albumesPublicos/${id}`, { titulo: id, uid: 'otro', fecha: ms(1000), ...d });
const post = (p, id, d = {}) => p.store.set(`galeria/${id}`, { titulo: id, url: 'https://api.telegram.org/fid/' + id, tipo: 'imagen', uid: 'u1', likedBy: [], fecha: ms(5), ...d });
const datos = (p) => {
  album(p, 'A', { titulo: 'Mis vacaciones', descripcion: 'Playa y sol', uid: 'u1', fecha: ms(3000) }); album(p, 'B', { titulo: 'Cumple', uid: 'otro', fecha: ms(2000) });
  post(p, 'a1', { album: 'A', thumb: 'https://api.telegram.org/fid/th1', fecha: ms(10) }); post(p, 'a2', { album: 'A', fecha: ms(11) }); post(p, 'a3', { album: 'A', borrado: true, fecha: ms(12) });
  post(p, 'l1', { fecha: ms(13) }); post(p, 'o1', { album: 'fantasma', fecha: ms(14) });
};
const idsGrid = (p) => [...p.$('galeria-grid').querySelectorAll('.card')].map((c) => c.dataset.id).sort();
const pestana = (p, v) => p.w.document.querySelector(`.vista[data-vista="${v}"]`);
const cartas = (p) => [...p.$('ap-lista').querySelectorAll('.ap-card')];
const nueva = async (o = {}) => { const p = crearPagina({ precarga: datos, ...o }); await tick(); return p; };

// ===== 1) Las fotos de un álbum no se mezclan con la galería general (ni parpadean mientras cargan) =====
let p = crearPagina({ retrasarAlbumes: true, precarga: datos }); await tick();
assert.deepEqual(idsGrid(p), ['l1'], 'mientras los álbumes no han cargado, las fotos de álbum no aparecen en la general');
p.liberarAlbumes(); await tick();
assert.deepEqual(idsGrid(p), ['l1', 'o1'], 'las de un álbum que existe van a su álbum; las de uno que ya no existe vuelven a la general');
console.log('OK 1) la galería general excluye las fotos de álbum (sin parpadeo) y recupera las huérfanas');

// ===== 2) La lista de álbumes =====
p = await nueva(); let { w, $ } = p;
pestana(p, 'albumes').click(); await tick();
assert.equal($('vista-albumes').hidden, false); assert.equal($('vista-publica').hidden, true);
assert.deepEqual(cartas(p).map((c) => c.dataset.id), ['A', 'B'], 'el más reciente primero');
assert.deepEqual(cartas(p).map((c) => c.querySelector('.ap-meta').textContent), ['2 elementos', 'Álbum vacío'], 'la foto en la papelera no cuenta');
assert.equal(cartas(p)[0].querySelector('.ap-tuyo').textContent, 'Tuyo'); assert.equal(cartas(p)[1].querySelector('.ap-tuyo'), null);
assert.match(cartas(p)[0].querySelector('img').src, /th1$/, 'la portada es una foto del álbum');
console.log('OK 2) lista: orden, conteo (sin papelera), marca "Tuyo" y portada');

// ===== 3) Abrir un álbum = la misma galería, filtrada =====
cartas(p)[0].click(); await tick();
assert.equal($('vista-publica').hidden, false); assert.equal($('vista-albumes').hidden, true); assert.equal($('ap-banner').hidden, false); assert.equal($('galeria-toolbar').hidden, true);
assert.equal($('ap-titulo').textContent, 'Mis vacaciones'); assert.equal($('ap-desc').textContent, 'Playa y sol'); assert.deepEqual(idsGrid(p), ['a1', 'a2']);
assert.equal(w.location.hash, '#a/A', 'la dirección apunta al álbum'); assert.ok(pestana(p, 'albumes').classList.contains('active'));
assert.equal($('btn-abrir-modal').hidden, false); assert.equal($('ap-editar').hidden, false); assert.equal($('ap-eliminar').hidden, false); assert.equal($('ap-nota').hidden, true);
$('ap-volver').click(); assert.equal($('vista-albumes').hidden, false); assert.equal(w.location.hash, ''); assert.equal($('vista-publica').hidden, true, 'al volver, se ve la lista y no la galería');
cartas(p)[1].click(); await tick();
assert.equal($('ap-nota').hidden, false, 'álbum ajeno: aviso'); assert.equal($('ap-editar').hidden, true); assert.equal($('ap-eliminar').hidden, true); assert.equal($('btn-abrir-modal').hidden, true, 'sin botón de subir');
p.cbAuth({ uid: 'admin1', isAnonymous: false }); assert.equal($('ap-editar').hidden, false, 'el admin puede editar cualquiera'); assert.equal($('ap-eliminar').hidden, false); assert.equal($('btn-abrir-modal').hidden, false);
p.cbAuth({ uid: 'u1', isAnonymous: true }); assert.equal($('ap-editar').hidden, true);
pestana(p, 'publico').click(); assert.deepEqual(idsGrid(p), ['l1', 'o1'], 'volver a la galería general sale del álbum'); assert.equal($('btn-abrir-modal').hidden, false); assert.equal($('ap-banner').hidden, true); assert.equal($('galeria-toolbar').hidden, false);
console.log('OK 3) abrir/cerrar un álbum, permisos de creador / ajeno / admin, y la galería general se restaura');

// ===== 4) Crear un álbum =====
p = await nueva(); ({ w, $ } = p);
pestana(p, 'albumes').click(); $('ap-crear').click();
assert.equal($('ap-modal').classList.contains('active'), true); assert.equal($('ap-modal-titulo').textContent, 'Nuevo álbum público'); assert.equal($('ap-guardar').textContent, 'Crear álbum');
const enviarAP = async () => { $('ap-form').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick(60); };
$('ap-input-titulo').value = '   '; await enviarAP(); assert.equal($('ap-error').textContent, 'Escribe un título para el álbum');
$('ap-input-titulo').value = ' Navidad 2026 '; $('ap-input-desc').value = ' Fiesta en casa '; await enviarAP();
const creado = [...p.store].find(([k]) => k.startsWith('albumesPublicos/auto')); assert.ok(creado, 'se guardó');
assert.deepEqual(Object.keys(creado[1]).sort(), ['descripcion', 'fecha', 'titulo', 'uid'], 'solo los campos que las reglas permiten'); assert.equal(creado[1].titulo, 'Navidad 2026'); assert.equal(creado[1].descripcion, 'Fiesta en casa'); assert.equal(creado[1].uid, 'u1');
assert.ok(creado[1].fecha.toMillis, 'la fecha la pone el servidor'); assert.ok(p.store.has('limites/u1'), 'marca el ritmo anti-spam'); assert.ok(p.toasts().includes('Álbum creado'));
assert.equal($('ap-modal').classList.contains('active'), false); assert.equal($('ap-titulo').textContent, 'Navidad 2026', 'se abre el álbum recién creado'); assert.equal(w.location.hash, '#' + 'a/' + creado[0].split('/')[1]); assert.equal($('btn-abrir-modal').hidden, false);
const idNuevo = creado[0].split('/')[1];
$('ap-volver').click(); $('ap-crear').click(); $('ap-input-titulo').value = 'Sin descripción'; $('ap-input-desc').value = ''; await enviarAP(); const sinD = [...p.store].find(([, d]) => d.titulo === 'Sin descripción')[1]; assert.equal('descripcion' in sinD, false, 'sin descripción no se guarda el campo');
console.log('OK 4) crear: validación, campos exactos, fecha del servidor, marca anti-spam, y se abre el álbum nuevo');

// ===== 5) Subir al álbum: la publicación lleva el campo "album" =====
$('ap-volver').click(); cartas(p).find((c) => c.dataset.id === idNuevo).click(); await tick();
$('btn-abrir-modal').click(); assert.equal($('modal-subida').classList.contains('active'), true); assert.equal($('subida-titulo').textContent, 'Subir a «Navidad 2026»');
w.document.querySelector('.tab[data-tipo="link"]').click(); $('video-titulo').value = 'Vista aérea'; $('video-link').value = 'https://youtu.be/abc123';
$('form-subida').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick(150);
const sub = [...p.store].find(([k, d]) => k.startsWith('galeria/') && d.titulo === 'Vista aérea'); assert.ok(sub, 'se publicó');
assert.equal(sub[1].album, idNuevo, 'lleva el id del álbum'); assert.equal(sub[1].uid, 'u1'); assert.ok(idsGrid(p).includes(sub[0].split('/')[1]), 'aparece en el álbum');
pestana(p, 'publico').click(); assert.equal(idsGrid(p).includes(sub[0].split('/')[1]), false, 'y NO en la galería general');
pestana(p, 'publico').click(); $('btn-abrir-modal').click(); assert.equal($('subida-titulo').textContent, 'Subir al rollo', 'fuera de un álbum se sube a la general'); $('modal-subida').classList.remove('active');
console.log('OK 5) subir dentro de un álbum añade "album"; la foto sale solo en su álbum; fuera de álbum sube a la general');

// ===== 6) Editar =====
p = await nueva(); ({ w, $ } = p); pestana(p, 'albumes').click(); cartas(p)[0].click(); await tick();
$('ap-editar').click(); assert.equal($('ap-modal-titulo').textContent, 'Editar álbum'); assert.equal($('ap-guardar').textContent, 'Guardar cambios'); assert.equal($('ap-input-titulo').value, 'Mis vacaciones'); assert.equal($('ap-input-desc').value, 'Playa y sol');
$('ap-input-titulo').value = 'Vacaciones 2026'; $('ap-input-desc').value = ''; await enviarAP();
const ed = p.store.get('albumesPublicos/A'); assert.equal(ed.titulo, 'Vacaciones 2026'); assert.equal('descripcion' in ed, false, 'descripción vacía: se borra el campo'); assert.equal(ed.uid, 'u1'); assert.equal(ed.fecha.toMillis(), 3000, 'la fecha original no cambia');
assert.equal($('ap-titulo').textContent, 'Vacaciones 2026'); assert.equal($('ap-desc').hidden, true); assert.ok(p.toasts().includes('Álbum actualizado'));
console.log('OK 6) editar: precarga el formulario, cambia título, borra la descripción vacía y conserva uid y fecha');

// ===== 7) Eliminar: los archivos van a la papelera =====
p = await nueva(); ({ w, $ } = p); pestana(p, 'albumes').click(); cartas(p)[0].click(); await tick();
$('ap-eliminar').click(); await tick();
assert.equal($('confirm-modal-title').textContent, 'Eliminar álbum'); assert.equal($('confirm-modal-message').textContent, 'Se borrarán el álbum «Mis vacaciones» y sus 2 archivos (irán a la papelera).');
$('confirm-modal-ok').click(); await tick(80);
assert.equal(p.store.has('albumesPublicos/A'), false); assert.equal(p.store.get('galeria/a1').borrado, true); assert.equal(p.store.get('galeria/a2').borrado, true); assert.equal(p.store.get('galeria/l1').borrado, undefined, 'lo demás no se toca');
assert.ok(p.toasts().includes('Álbum eliminado')); assert.equal($('vista-albumes').hidden, false, 'vuelve a la lista'); assert.deepEqual(cartas(p).map((c) => c.dataset.id), ['B']);
pestana(p, 'publico').click(); assert.deepEqual(idsGrid(p), ['l1', 'o1'], 'sus archivos no reaparecen en la general: están en la papelera');
p.store.set('galeria/a1', { ...p.store.get('galeria/a1'), borrado: false }); p.avisar(); assert.deepEqual(idsGrid(p), ['a1', 'l1', 'o1'], 'si el admin restaura un archivo cuyo álbum ya no existe, vuelve a la general');
// álbum vacío: otro mensaje
pestana(p, 'albumes').click(); album(p, 'B', { titulo: 'Cumple', uid: 'u1', fecha: ms(2000) }); p.avisar(); cartas(p)[0].click(); await tick(); $('ap-eliminar').click(); await tick(); assert.equal($('confirm-modal-message').textContent, 'Se borrará el álbum «Cumple».'); $('confirm-modal-cancel').click(); await tick();
console.log('OK 7) eliminar: confirma con el número de archivos, los manda a la papelera y borra el álbum; restaurar uno lo devuelve a la general');

// ===== 8) Lo borran mientras lo miras =====
p = await nueva(); ({ w, $ } = p); pestana(p, 'albumes').click(); cartas(p)[1].click(); await tick();
p.store.delete('albumesPublicos/B'); p.avisar(); assert.equal($('vista-albumes').hidden, false); assert.ok(p.toasts().includes('Este álbum ya no existe')); assert.deepEqual(cartas(p).map((c) => c.dataset.id), ['A']);
console.log('OK 8) si borran el álbum mientras lo miras, vuelves a la lista con un aviso');

// ===== 9) Enlaces directos =====
p = crearPagina({ hash: '#a/A', precarga: datos }); await tick(); assert.equal(p.$('ap-banner').hidden, false); assert.equal(p.$('ap-titulo').textContent, 'Mis vacaciones'); assert.deepEqual(idsGrid(p), ['a1', 'a2']);
p = crearPagina({ hash: '#p/a1', precarga: datos }); await tick(); assert.equal(p.$('ap-titulo').textContent, 'Mis vacaciones', 'un enlace a una foto de álbum abre su álbum'); assert.equal(p.$('lightbox').classList.contains('active'), true, 'y la foto');
p = crearPagina({ hash: '#p/l1', precarga: datos }); await tick(); assert.equal(p.$('ap-banner').hidden, true); assert.equal(p.$('lightbox').classList.contains('active'), true);
p = crearPagina({ hash: '#a/noexiste', precarga: datos }); await tick(); assert.equal(p.$('ap-banner').hidden, true, 'un álbum que no existe: se queda en la general'); assert.equal(p.$('vista-publica').hidden, false);
p = crearPagina({ hash: '#p/o1', precarga: datos }); await tick(); assert.equal(p.$('ap-banner').hidden, true, 'foto cuyo álbum ya no existe: se muestra en la general');
console.log('OK 9) enlaces #a/<id> y #p/<id> (incluida una foto dentro de un álbum, un álbum inexistente y una foto huérfana)');

// ===== 10) Seguridad de la interfaz y teclado =====
p = crearPagina({ precarga: (o) => { datos(o); album(o, 'X', { titulo: '<img src=x onerror=alert(1)>', descripcion: '<b>negrita</b>', uid: 'u1', fecha: ms(9000) }); } }); await tick(); ({ w, $ } = p);
pestana(p, 'albumes').click(); assert.equal(cartas(p)[0].querySelector('strong').textContent, '<img src=x onerror=alert(1)>'); assert.equal(cartas(p)[0].querySelectorAll('img').length, 0, 'el título no se interpreta como HTML');
cartas(p)[0].click(); assert.equal($('ap-titulo').textContent, '<img src=x onerror=alert(1)>'); assert.equal($('ap-desc').querySelector('b'), null);
$('ap-editar').click(); w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); assert.equal($('ap-modal').classList.contains('active'), false, 'Escape cierra el formulario');
console.log('OK 10) los títulos y descripciones no se interpretan como HTML; Escape cierra el formulario');

// ===== 11) Inglés =====
p = await nueva({ idioma: 'es' }); ({ w, $ } = p); pestana(p, 'albumes').click(); await tick(); $('btn-idioma').click();
assert.equal(pestana(p, 'albumes').querySelector('span').textContent, 'Public albums'); assert.deepEqual(cartas(p).map((c) => c.querySelector('.ap-meta').textContent), ['2 items', 'Empty album']); assert.equal(cartas(p)[0].querySelector('.ap-tuyo').textContent, 'Yours');
assert.equal(cartas(p)[0].getAttribute('aria-label'), 'Open album “Mis vacaciones”'); $('ap-crear').click(); assert.equal($('ap-modal-titulo').textContent, 'New public album'); assert.equal($('ap-input-titulo').placeholder, 'E.g. My vacation');
$('ap-input-titulo').value = ''; await enviarAP(); assert.equal($('ap-error').textContent, 'Write a title for the album'); $('btn-idioma').click(); assert.equal($('ap-error').textContent, 'Escribe un título para el álbum', 'el error mostrado cambia de idioma'); $('btn-idioma').click();
$('ap-cerrar').click(); cartas(p)[0].click(); await tick(); assert.equal($('ap-volver').textContent.trim(), 'Back to albums'); $('ap-eliminar').click(); await tick();
assert.equal($('confirm-modal-message').textContent, 'The album “Mis vacaciones” and its 2 files will be deleted (they will go to the trash).'); $('confirm-modal-cancel').click(); await tick();
cartas(p); pestana(p, 'albumes').click(); album(p, 'C', { titulo: 'Uno', fecha: ms(500) }); post(p, 'c1', { album: 'C' }); p.avisar(); assert.equal(cartas(p).find((c) => c.dataset.id === 'C').querySelector('.ap-meta').textContent, '1 item');
console.log('OK 11) inglés: pestaña, lista, plural (1 item / 2 items), formulario, errores y confirmación');
console.log('TODAS LAS PRUEBAS DE ÁLBUMES PÚBLICOS PASARON'); process.exit(0);
