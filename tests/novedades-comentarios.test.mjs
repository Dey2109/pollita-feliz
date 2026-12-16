// Prueba de NOVEDADES (solo admin) y COMENTARIOS: node tests/novedades-comentarios.test.mjs
import assert from 'node:assert/strict';
import { crearPagina, tick, ms } from './harness.mjs';
const post = (p, id, d = {}) => p.store.set(`galeria/${id}`, { titulo: id, url: 'https://api.telegram.org/fid/' + id, tipo: 'imagen', uid: 'u1', likedBy: [], fecha: ms(5), ...d });
const nov = (p, id, d = {}) => p.store.set(`novedades/${id}`, { titulo: id, texto: 'texto ' + id, tipo: 'aviso', fijada: false, fecha: ms(1_600_000_000_000), ...d });
const pestana = (p, v) => p.w.document.querySelector(`.vista[data-vista="${v}"]`);

// ---------- Novedades ----------
let p = crearPagina({ precarga: (o) => { nov(o, 'vieja', { tipo: 'evento' }); nov(o, 'nueva', { tipo: 'version', version: '2.1', fecha: ms(1_650_000_000_000) }); nov(o, 'fijada', { tipo: 'proximamente', fijada: true, version: 'v3', fecha: ms(1_500_000_000_000) }); nov(o, 'xss', { titulo: '<img src=x onerror=alert(1)>', fecha: ms(1_400_000_000_000) }); } });
await tick(); let { w, $ } = p;
const tarjetas = () => [...$('nov-lista').querySelectorAll('.nov-card')];
assert.deepEqual(tarjetas().map((c) => c.dataset.id), ['fijada', 'nueva', 'vieja', 'xss'], 'las fijadas primero; luego las más recientes');
assert.deepEqual(tarjetas().slice(0, 2).map((c) => c.querySelector('.nov-version').textContent), ['v3', 'v2.1']); assert.equal(tarjetas()[3].querySelector('img'), null, 'el HTML de una novedad no se ejecuta');
assert.equal($('form-nov').hidden, true, 'un visitante no ve el formulario'); assert.equal(w.document.querySelectorAll('.nov-acciones').length, 0);
p.cbAuth({ uid: 'admin1', isAnonymous: false }); assert.equal($('form-nov').hidden, false); assert.equal(w.document.querySelectorAll('.nov-acciones').length, 4);
const enviarNov = async () => { $('form-nov').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick(40); };
$('nov-tipo').value = 'version'; $('nov-version').value = '4.0'; $('nov-titulo').value = ' Álbumes '; $('nov-texto').value = ' Ya hay álbumes públicos '; $('nov-fijada').checked = true; await enviarNov();
const creada = [...p.store].find(([k]) => k.startsWith('novedades/auto')); assert.deepEqual(Object.keys(creada[1]).sort(), ['fecha', 'fijada', 'texto', 'tipo', 'titulo', 'version']); assert.equal(creada[1].titulo, 'Álbumes'); assert.ok(p.toasts().includes('Novedad publicada'));
p.cbAuth({ uid: 'u9', isAnonymous: true }); $('nov-titulo').value = 'Intruso'; $('nov-texto').value = 'x'; await enviarNov(); assert.equal($('nov-error').textContent, 'Solo el admin puede publicar novedades'); assert.ok(![...p.store.values()].some((d) => d.titulo === 'Intruso'));
p.cbAuth({ uid: 'admin1', isAnonymous: false });
console.log('OK novedades: orden, HTML inerte, solo el admin ve y usa el formulario, publicar guarda los campos exactos');
pestana(p, 'novedades').click(); assert.equal($('vista-novedades').hidden, false); assert.equal($('vista-publica').hidden, true); pestana(p, 'publico').click(); assert.equal($('vista-publica').hidden, false); assert.equal($('vista-novedades').hidden, true);
console.log('OK navegación: Galería <-> Novedades sigue funcionando tras añadir los álbumes');

// ---------- Comentarios ----------
const q = crearPagina({ precarga: (o) => { post(o, 'foto1', { titulo: 'Mi playa', uid: 'u1' }); post(o, 'foto2', { uid: 'otro' });
  o.store.set('galeria/foto1/comentarios/c1', { texto: 'qué linda', alias: 'Ana', uid: 'ana', fecha: ms(1000) }); o.store.set('galeria/foto1/comentarios/c2', { texto: '<b>hola</b>', uid: 'u1', fecha: ms(2000) }); } });
await tick(); const $q = q.$, wq = q.w; const tarj = (id) => $q('galeria-grid').querySelector(`[data-id="${id}"]`);
tarj('foto1').querySelector('.card-btn.comment').click(); await tick();
const lis = () => [...$q('coment-lista').querySelectorAll('.coment')];
assert.deepEqual(lis().map((l) => l.querySelector('.coment-texto').textContent), ['qué linda', '<b>hola</b>']); assert.equal(lis()[1].querySelector('b'), null); assert.equal(lis()[1].querySelector('strong').textContent, 'Anónimo');
assert.equal(lis().filter((l) => l.querySelector('.cola-btn[title="Eliminar comentario"]')).length, 2, 'el dueño de la publicación puede moderar (borrar) todos');
$q('coment-cerrar').click(); tarj('foto2').querySelector('.card-btn.comment').click(); await tick(); q.store.set('galeria/foto2/comentarios/z', { texto: 'ajeno', uid: 'ana', fecha: ms(1) }); q.avisar(); assert.equal(lis()[0].querySelector('.cola-btn[title="Eliminar comentario"]'), null, 'en una publicación ajena no puedo borrar comentarios ajenos'); assert.ok(lis()[0].querySelector('.cola-btn[title="Reportar"]'), 'pero sí reportarlos');
$q('coment-alias').value = ' Dey '; $q('coment-texto').value = ' ¡Qué recuerdo! '; $q('form-coment').dispatchEvent(new wq.Event('submit', { cancelable: true })); await tick(60);
const nuevo = [...q.store].find(([k]) => k.startsWith('galeria/foto2/comentarios/auto')); assert.deepEqual(Object.keys(nuevo[1]).sort(), ['alias', 'fecha', 'texto', 'uid']); assert.equal(nuevo[1].texto, '¡Qué recuerdo!'); assert.ok(q.store.has('limites/u1'));
wq.document.dispatchEvent(new wq.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); assert.equal($q('coment-modal').classList.contains('active'), false);
console.log('OK comentarios: abrir, texto inerte, permisos de borrado, enviar con los campos exactos y marca anti-spam, Escape');

// ---------- Reacciones y comentarios en las NOVEDADES ----------
const N = crearPagina({ precarga: (o) => { nov(o, 'aviso1', { titulo: 'Lanzamiento', tipo: 'aviso' }); nov(o, 'aviso2', { titulo: 'Otra' });
  o.store.set('novedades/aviso1/comentarios/c1', { texto: 'se ve genial', alias: 'Ana', uid: 'ana', fecha: ms(1000) }); o.store.set('novedades/aviso1/comentarios/c2', { texto: 'mío', uid: 'u1', fecha: ms(2000) }); } });
await tick(); const $n = N.$, wn = N.w; const tn = (id) => $n('nov-lista').querySelector(`.nov-card[data-id="${id}"]`);
assert.ok(tn('aviso1').querySelector('.reac .like-btn'), 'cada novedad tiene reacciones'); assert.equal(tn('aviso1').querySelector('.nov-coment-btn').textContent, 'Comentarios');
tn('aviso1').querySelector('.like-btn').click(); await tick(); assert.deepEqual(N.store.get('novedades/aviso1').reac, { u1: 'corazon' }, 'un toque = ❤️, guardado solo en TU entrada');
assert.ok(tn('aviso1').querySelector('.like-btn.liked'), 'y se ve marcado'); assert.equal(tn('aviso1').querySelector('.like-btn span:last-child').textContent, '1');
tn('aviso1').querySelector('.reac-op[title="Me divierte"]').click(); await tick(); assert.deepEqual(N.store.get('novedades/aviso1').reac, { u1: 'risa' }, 'la paleta cambia tu reacción'); assert.equal(N.store.get('novedades/aviso2').reac, undefined, 'y no toca otras novedades');
N.store.set('novedades/aviso1', { ...N.store.get('novedades/aviso1'), reac: { u1: 'risa', ana: 'aplauso' } }); N.avisar(); assert.equal(tn('aviso1').querySelector('.like-btn span:last-child').textContent, '2', 'cuenta las reacciones de todos');
tn('aviso1').querySelector('.like-btn').click(); await tick(); assert.deepEqual(N.store.get('novedades/aviso1').reac, { ana: 'aplauso' }, 'tocar tu misma reacción otra vez la quita, sin tocar la de los demás');
tn('aviso1').querySelector('.nov-coment-btn').click(); await tick();
const lisN = () => [...$n('coment-lista').querySelectorAll('.coment')];
assert.equal($n('coment-modal').classList.contains('active'), true); assert.equal($n('coment-post').textContent, 'Lanzamiento'); assert.deepEqual(lisN().map((l) => l.querySelector('.coment-texto').textContent), ['se ve genial', 'mío']);
assert.deepEqual(lisN().map((l) => !!l.querySelector('.cola-btn[title="Eliminar comentario"]')), [false, true], 'en una novedad solo borras el tuyo (no hay "dueño de la publicación")');
$n('coment-alias').value = 'Dey'; $n('coment-texto').value = 'encontré un error en los botones'; $n('form-coment').dispatchEvent(new wn.Event('submit', { cancelable: true })); await tick(60);
const nuevoN = [...N.store].find(([k]) => k.startsWith('novedades/aviso1/comentarios/auto')); assert.ok(nuevoN, 'el comentario se guarda DENTRO de la novedad'); assert.deepEqual(Object.keys(nuevoN[1]).sort(), ['alias', 'fecha', 'texto', 'uid']); assert.equal([...N.store.keys()].some((k) => k.startsWith('galeria/')), false, 'y no en la galería');
lisN()[0].querySelector('.cola-btn[title="Reportar"]').click(); wn.document.querySelector('#form-reporte input[value="acoso"]').click(); $n('form-reporte').dispatchEvent(new wn.Event('submit', { cancelable: true })); await tick(60);
const rN = N.store.get('reportes/comentario_c1_u1'); assert.equal(rN.coleccion, 'novedades', 'el reporte recuerda que el comentario es de una novedad'); assert.equal(rN.padreId, 'aviso1');
$n('coment-cerrar').click();
N.cbAuth({ uid: 'admin1', isAnonymous: false }); await tick(); tn('aviso1').querySelector('.nov-coment-btn').click(); await tick(); assert.equal(lisN().filter((l) => l.querySelector('.cola-btn[title="Eliminar comentario"]')).length, 3, 'el admin puede borrar todos'); $n('coment-cerrar').click();
wn.document.querySelector('#tab-reportes').click(); await tick(); const cardR = $n('rep-lista').querySelector('.rep-card'); cardR.querySelector('.cola-btn[title="Eliminar comentario"]').click(); await tick(80);
assert.equal(N.store.has('novedades/aviso1/comentarios/c1'), false, 'el panel de reportes borra el comentario de la NOVEDAD (no busca en la galería)'); assert.equal(N.store.get('reportes/comentario_c1_u1').estado, 'resuelto');
console.log('OK novedades con reacciones y comentarios: reaccionar/cambiar/quitar, contadores, comentarios dentro de la novedad, permisos de borrado, reportar y moderar desde el panel');
// reglas (estáticas)
import fs from 'node:fs'; const reglas = fs.readFileSync(new URL('../backend/firestore.rules', import.meta.url), 'utf8');
const bNov = reglas.slice(reglas.indexOf('match /novedades/{nid}'), reglas.indexOf('// ---------- Álbumes privados'));
assert.ok(bNov.length > 500, 'se encontró el bloque de novedades'); assert.ok(bNov.includes("affectedKeys().hasOnly(['reac'])") && bNov.includes("hasOnly([request.auth.uid])"), 'cualquiera puede reaccionar, pero solo en su propia entrada'); assert.ok(bNov.includes("'fecha', 'reac'])"), 'el admin puede editar sin romper las reacciones');
assert.ok(bNov.includes("get('reac', {}) == resource.data.get('reac', {})"), 'y editar no modifica las reacciones'); assert.ok(bNov.includes('match /comentarios/{cid}') && bNov.includes("novedades/$(nid)"), 'comentarios dentro de la novedad');
assert.ok(reglas.includes("'padreId', 'coleccion'") && reglas.includes("coleccion in ['galeria', 'novedades']"), 'los reportes admiten la colección del comentario');
console.log('OK reglas: reacciones solo en tu entrada, admin no pisa reacciones, comentarios de novedades, reportes con colección');
console.log('TODAS LAS PRUEBAS DE NOVEDADES Y COMENTARIOS PASARON'); process.exit(0);
