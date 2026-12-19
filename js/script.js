// =====================================================================
// POLLITA FELIZ - script.js (versión corregida)
// Idea central: en el navegador NADA es secreto. Todo lo que ponga aquí
// lo puede leer cualquiera. Por eso ya no hay token de bot ni contraseña
// de admin: la seguridad real vive en Firebase Auth + reglas de Firestore.
// =====================================================================
import { db, auth, WORKER_URL } from './config.js';
import { crearAlbumCripto, abrirAlbumCripto, cifrarBytes, descifrarBytes, cifrarJSON, descifrarJSON, aB64, deB64, agrupar, normalizarCodigo, validarSecreto, CODIGO_VALIDO } from './cripto.js';
import { tx, idiomaActual, setIdioma, idiomaInicial, localeActual, traducirDocumento } from './i18n.js';
import { collection, deleteDoc, doc, onSnapshot, query, orderBy, limit, where, serverTimestamp, updateDoc, arrayUnion, arrayRemove, writeBatch, deleteField, getDoc }
    from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { signInAnonymously, signInWithEmailAndPassword, signOut, onAuthStateChanged }
    from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

// Quitamos cualquier "/" sobrante al final: con "…workers.dev/" + "/upload" salía "//upload" y daba 404.
const WORKER_BASE = WORKER_URL.replace(/\/+$/, '');
const $ = (id) => document.getElementById(id);
// Código del error de Firebase (ej. permission-denied) para ver la causa real en vez de un aviso genérico.
const cod = (e) => (e?.code ? ` (${e.code})` : '');
// localStorage puede lanzar error (modo privado, almacenamiento lleno): este envoltorio evita que eso rompa la página.
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento: seguimos */ } } };
const novState = { lista: [], editando: null }; // novedades (se declara arriba porque actualizarUIAdmin puede ejecutarse pronto)
const albumesPub = { lista: [], listo: false, limite: 50, hayMas: false, extra: new Map(), faltan: new Set(), unsub: null }; // álbumes públicos (se declara arriba por la misma razón)
let albumActivoId = null;                          // el álbum público que se está viendo (null = la galería general)
let ctxAlbumActual = '';                           // para saber cuándo hay que limpiar búsqueda y filtros (al entrar o salir de un álbum)
let apEditando = null;                             // null = creando un álbum; si no, el álbum que se está editando
const reportesAdmin = { lista: [], unsub: null, filtro: 'abiertos' }; // reportes (solo los carga el admin; se declara arriba por la misma razón)
// ---- Carga por tramos: Firestore cobra por documento leído, así que NO se baja toda la base de datos en cada visita ----
const POR_CARGA = 150; // publicaciones que se piden de golpe, y otras tantas cada vez que se pulsa "Cargar más"
const fuentes = { feed: [], album: [], extra: new Map(), faltan: new Set(), pidiendo: new Set(), limite: POR_CARGA, hayMas: false, unsubFeed: null, unsubAlbum: null };
let comentActual = null;                          // { id, titulo, duenoPost, items, unsub } de la publicación cuyos comentarios están abiertos
// "Nuevo": lo que otras personas publicaron desde tu última visita. La fecha se guarda en ESTE navegador.
// 0 = primera visita: no se marca nada como nuevo (si no, absolutamente todo lo sería).
const VISITA_PREVIA = Number(ls.get('pf_ultima_visita')) || 0;
const guardarVisita = () => ls.set('pf_ultima_visita', String(Date.now()));
addEventListener('pagehide', guardarVisita);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') guardarVisita(); }); // en celular "pagehide" no siempre se dispara
const fmtFecha = (ms) => new Intl.DateTimeFormat(localeActual(), { day: 'numeric', month: 'short', year: 'numeric' }).format(ms);
const esNuevo = (i) => VISITA_PREVIA > 0 && i.uid !== estado.user?.uid && (i.fecha?.toMillis?.() || 0) > VISITA_PREVIA;
const ITEMS_POR_PAGINA = 15;

// Un solo objeto de estado: así es fácil saber qué datos mueven la pantalla.
const estado = { user: null, items: [], imagenes: [], visibles: [], filtro: 'todo', busqueda: '', pagina: 1, tipoSubida: 'archivo', lbIdx: 0, subiendo: false, listo: false, foco: null, cola: [], titulo: '', orden: 'subida', seleccion: [], vista: 'publico', destino: null, privado: null };

// Admin = usuario con correo/clave (no anónimo). OJO: esto solo cambia la UI;
// quien realmente manda es firestore.rules, que valida en el servidor.
const esAdmin = () => !!estado.user && !estado.user.isAnonymous;

// ---------- Utilidades seguras ----------
// Creamos nodos con textContent en vez de innerHTML: el texto del usuario
// nunca se interpreta como HTML, así que no hay XSS ni comillas que rompan atributos.
function el(tag, props = {}, ...hijos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v);
    }
    hijos.flat().filter(Boolean).forEach((h) => n.append(h));
    return n;
}
const icono = (clase) => el('i', { class: clase });

// Solo aceptamos URLs https; bloquea "javascript:" y similares.
function urlSegura(u) {
    try { const x = new URL(u); return x.protocol === 'https:' ? x.href : ''; } catch { return ''; }
}

// En Firestore guardamos el file_id de Telegram (permanente) dentro de una URL "de mentira":
// https://api.telegram.org/fid/<file_id>. Cumple las reglas (https) y no lleva ningún secreto.
// Para MOSTRAR un archivo la página NO habla con Telegram: usa el Worker, que es quien tiene el token
// y siempre pide una ruta fresca (las rutas de Telegram caducan).
const FID_BASE = 'https://api.telegram.org/fid/';
const urlTelegram = (fileId) => Promise.resolve(`${WORKER_BASE}/file/${encodeURIComponent(fileId)}`);
const urlMedia = (u) => urlSegura(u || '');
// Para file_id de Telegram arma la dirección del Worker; para otros links (Catbox, etc.) los deja como están.
const resolverMedia = (u) => (u || '').startsWith(FID_BASE) ? urlTelegram(u.slice(FID_BASE.length)) : Promise.resolve(urlMedia(u));

// ---------- Toasts ----------
function mostrarToast(msg, tipo = 'info', ms = 3000) {
    const cont = $('toast-container'); if (!cont) return;
    const iconos = { success: '✓', error: '✕', warning: '!', info: 'i' };
    const toast = el('div', { class: `toast ${tipo}` },
        el('span', { class: 'toast-icon', text: iconos[tipo] || 'i' }),
        el('span', { class: 'toast-message', text: tx(msg) }),
        el('button', { class: 'toast-close', text: '×' }));
    const cerrar = () => {
        toast.classList.add('hiding');
        setTimeout(() => toast.remove(), 250);
    };
    toast.addEventListener('click', cerrar);
    cont.append(toast);
    if (ms > 0) setTimeout(cerrar, ms);
}

// ---------- Modales (reusan el HTML existente) ----------
function pedirTexto(titulo, tipoInput = 'password', placeholder = '', inicial = '') {
    return new Promise((resolve) => {
        const m = $('pin-modal'), inp = $('pin-modal-input');
        $('pin-modal-title').textContent = tx(titulo);
        inp.type = tipoInput; inp.placeholder = tx(placeholder); inp.value = inicial;
        // Le dice al navegador qué es este campo: así puede ofrecer tu correo y tu clave guardados, y no guarda un título como si fuera una contraseña.
        inp.autocomplete = tipoInput === 'password' ? 'current-password' : tipoInput === 'email' ? 'username' : 'off'; // "inicial" sirve para editar un texto que ya existe
        m.classList.add('active');
        setTimeout(() => { inp.focus(); inp.select(); }, 100);
        const fin = (valor) => { m.classList.remove('active'); resolve(valor); };
        $('pin-modal-confirm').onclick = () => fin(inp.value.trim());
        $('pin-modal-cancel').onclick = () => fin(null);
        inp.onkeydown = (e) => { if (e.key === 'Enter') fin(inp.value.trim()); };
    });
}
// Dentro de un <form>, Enter "envía" el formulario y la página se recargaría: lo frenamos (el valor se resuelve con los botones).
$('pin-form').addEventListener('submit', (e) => e.preventDefault());
function confirmar(titulo, mensaje, textoOk = 'Eliminar') {
    return new Promise((resolve) => {
        const m = $('confirm-modal');
        $('confirm-modal-title').textContent = tx(titulo);
        $('confirm-modal-message').textContent = tx(mensaje);
        $('confirm-modal-ok').textContent = tx(textoOk); // antes siempre decía "Eliminar", aunque la acción fuera otra
        m.classList.add('active');
        const fin = (v) => { m.classList.remove('active'); resolve(v); };
        setTimeout(() => $('confirm-modal-cancel').focus(), 100); // el foco empieza en la opción segura
        $('confirm-modal-ok').onclick = () => fin(true);
        $('confirm-modal-cancel').onclick = () => fin(false);
    });
}

// ---------- Autenticación ----------
// Todo visitante entra como "anónimo": Firebase le da un uid único.
// Ese uid se guarda en cada publicación y las reglas dejan borrar solo al dueño.
onAuthStateChanged(auth, (user) => {
    if (!user) { signInAnonymously(auth).catch((err) => { console.error(err); mostrarToast(tx('No se pudo iniciar sesión: ') + err.code, 'error', 6000); }); return; }
    estado.user = user;
    // Para comparar con el UID de las reglas: si eres admin, este UID debe ser EXACTAMENTE el que pusiste en firestore.rules.
    console.info('Sesión:', user.uid, user.isAnonymous ? '(anónima)' : '(con correo)');
    actualizarUIAdmin();
    mostrarPagina(); // re-dibuja para mostrar/ocultar botones de borrar
});

// Si la sesión anónima falló porque no había internet, se reintenta sola cuando vuelva la conexión
// (antes había que recargar la página a mano).
window.addEventListener('online', () => { if (!estado.user) signInAnonymously(auth).catch(() => {}); });

function actualizarUIAdmin() {
    const b = $('btn-admin'); if (!b) return;
    b.replaceChildren(icono(esAdmin() ? 'fas fa-crown' : 'fas fa-lock'));
    b.classList.toggle('admin-activo', esAdmin());
    b.title = tx(esAdmin() ? 'Salir del modo admin' : 'Admin');
    b.setAttribute('aria-label', b.title); // los lectores de pantalla no leen el ícono, leen esto
    // La papelera solo existe para el admin; si sales del modo admin con ella abierta, volvemos a "Todo".
    const chip = $('filtro-papelera'); if (chip) chip.hidden = !esAdmin();
    $('form-nov').hidden = !esAdmin(); pintarNovedades(); refrescarComentarios(); actualizarBannerAlbum(); pintarAlbumesPub(); gestionarReportes(); // lo que puedes hacer en novedades, comentarios, álbumes y reportes depende de quién eres
    if (!esAdmin() && estado.filtro === 'papelera') { estado.filtro = 'todo'; marcarFiltro(); }
}

$('btn-admin')?.addEventListener('click', async () => {
    if (esAdmin()) {
        if (await confirmar('Salir del modo admin', '¿Seguro que quieres salir?', 'Salir')) {
            await signOut(auth); // onAuthStateChanged nos vuelve a poner como anónimo
            mostrarToast('Modo admin desactivado', 'info');
        }
        return;
    }
    const correo = await pedirTexto('Correo de admin', 'email', 'correo@ejemplo.com');
    if (!correo) return;
    const clave = await pedirTexto('Contraseña de admin', 'password', 'Contraseña');
    if (!clave) return;
    try {
        await signInWithEmailAndPassword(auth, correo, clave); // se valida en el servidor
        mostrarToast('Modo admin activado', 'success');
    } catch { mostrarToast('Credenciales incorrectas', 'error'); }
});

// ---------- Firestore (tiempo real) ----------
// Tres fuentes se funden en estado.items (que es lo que usan la galería, los álbumes, los enlaces, la búsqueda y los reportes):
//   feed  = las N publicaciones más recientes, en tiempo real. N crece con "Cargar más".
//   album = TODAS las del álbum que estás mirando (consulta propia): así un álbum viejo se ve completo aunque no esté entre las N recientes.
//   extra = publicaciones pedidas sueltas (un enlace directo o un reporte sobre algo antiguo).
function recomponerItems() {
    const todas = new Map();
    for (const i of fuentes.extra.values()) todas.set(i.id, i);   // el orden importa: lo que viene en vivo pisa a lo pedido suelto
    for (const i of fuentes.album) todas.set(i.id, i);
    for (const i of fuentes.feed) todas.set(i.id, i);
    const ms = (i) => i.fecha?.toMillis?.() ?? Date.now();        // una publicación recién enviada aún no tiene la hora del servidor: cuenta como "ahora"
    estado.items = [...todas.values()].sort((a, b) => ms(b) - ms(a));
}
function suscribirGaleria() {
    fuentes.unsubFeed?.();
    fuentes.unsubFeed = onSnapshot(query(collection(db, 'galeria'), orderBy('fecha', 'desc'), limit(fuentes.limite)), (snap) => {
        $('loading-skeleton').style.display = 'none';
        fuentes.feed = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
        fuentes.hayMas = snap.size >= fuentes.limite; // si llegó el máximo pedido, probablemente hay más
        recomponerItems(); actualizarCargarMas();
        // Ya NO reiniciamos a la página 1: si alguien sube algo mientras miras la 3, te quedas en la 3.
        mostrarPagina(); pintarAlbumesPub(); actualizarBannerAlbum();
        if (!estado.listo) { estado.listo = true; irAPublicacion(); } // si entraron por un enlace #p/<id>, vamos a esa publicación
    }, (err) => {
        console.error(err);
        mostrarToast('Error al cargar la galería', 'error');
    });
}
suscribirGaleria();
function actualizarCargarMas() { $('btn-cargar-mas').hidden = !(fuentes.hayMas && !albumActivoId); $('btn-cargar-mas').disabled = false; }
$('btn-cargar-mas').addEventListener('click', () => { $('btn-cargar-mas').disabled = true; fuentes.limite += POR_CARGA; suscribirGaleria(); });
function escucharItemsAlbum(id) { // al entrar en un álbum se escucha SU consulta; al salir se deja de escuchar
    fuentes.unsubAlbum?.(); fuentes.unsubAlbum = null; fuentes.album = []; recomponerItems();
    if (!id) return;
    fuentes.unsubAlbum = onSnapshot(query(collection(db, 'galeria'), where('album', '==', id)), (snap) => { // sin orderBy a propósito: así no hace falta crear un índice en Firebase
        if (albumActivoId !== id) return;
        fuentes.album = snap.docs.map((d) => ({ ...d.data(), id: d.id })); recomponerItems();
        mostrarPagina(); pintarAlbumesPub(); actualizarBannerAlbum();
    }, (err) => { console.error(err); mostrarToast('Error al cargar la galería', 'error'); });
}
async function asegurarItem(id) { // pide UNA publicación que no está cargada (un enlace directo, un reporte antiguo)
    const ya = estado.items.find((i) => i.id === id); if (ya) return ya;
    if (fuentes.faltan.has(id) || fuentes.pidiendo.has(id)) return null; // ya sabemos que no existe, o ya se está pidiendo: no se repite
    fuentes.pidiendo.add(id);
    try {
        const s = await getDoc(doc(db, 'galeria', id));
        if (!s.exists()) { fuentes.faltan.add(id); return null; }
        const item = { ...s.data(), id: s.id }; fuentes.extra.set(id, item); recomponerItems(); return item;
    } catch (e) { console.error(e); fuentes.faltan.add(id); return null; }
    finally { fuentes.pidiendo.delete(id); }
}
async function asegurarAlbum(id) { // lo mismo, para un álbum que no está entre los que se cargaron
    if (albumExiste(id)) return albumPorId(id);
    if (albumesPub.faltan.has(id)) return null;
    try {
        const s = await getDoc(doc(db, 'albumesPublicos', id));
        if (!s.exists()) { albumesPub.faltan.add(id); return null; }
        const a = { ...s.data(), id: s.id }; albumesPub.extra.set(id, a); return a;
    } catch (e) { console.error(e); albumesPub.faltan.add(id); return null; }
}

function detectarTipo(url, tipoDB) {
    const u = (url || '').toLowerCase();
    if (/youtube\.com|youtu\.be/.test(u)) return 'youtube';
    if (/vimeo\.com/.test(u)) return 'vimeo';
    if (/\.(jpg|jpeg|png|gif|webp)(\?|$)/.test(u) || tipoDB === 'imagen') return 'imagen';
    if (/\.(mp4|webm|ogg|mov)(\?|$)/.test(u) || tipoDB === 'video') return 'video';
    return 'enlace';
}

// ---------- Paginación + tarjetas ----------
function mostrarPagina() {
    const grid = $('galeria-grid');
    // Primero filtramos (tipo + texto) y DESPUÉS paginamos, para que las páginas cuenten solo lo visible.
    const texto = estado.busqueda.toLowerCase();
    // "borrado" = soft delete: el documento sigue en Firestore pero está en la papelera (solo la ve el admin).
    const base = estado.items.filter((i) => estado.filtro === 'papelera' ? i.borrado === true : (!i.borrado && perteneceAVista(i))); // la papelera (admin) ve todo; lo demás depende de si estás en un álbum
    estado.visibles = base.filter((i) => {
        const esImg = detectarTipo(i.url, i.tipo) === 'imagen';
        const okTipo = ['todo', 'papelera'].includes(estado.filtro) || (estado.filtro === 'imagen') === esImg;
        return okTipo && i.titulo.toLowerCase().includes(texto);
    });
    // Orden elegido: lo recién subido (como llega de Firestore), la fecha en que se tomó la foto, o lo más querido.
    const cuando = (i) => i.tomada ?? i.fecha?.toMillis?.() ?? Date.now(); // sin fecha de toma se usa la de subida
    if (estado.orden === 'foto') estado.visibles.sort((a, b) => cuando(b) - cuando(a));
    else if (estado.orden === 'queridas') estado.visibles.sort((a, b) => contarReacciones(b).total - contarReacciones(a).total || cuando(b) - cuando(a));
    // El lightbox navega solo entre las imágenes que se están viendo.
    estado.imagenes = estado.visibles.filter((i) => detectarTipo(i.url, i.tipo) === 'imagen');
    const total = Math.max(1, Math.ceil(estado.visibles.length / ITEMS_POR_PAGINA));
    estado.pagina = Math.min(estado.pagina, total); // por si se borró el último de la última página
    $('empty-state').style.display = estado.visibles.length ? 'none' : 'block';
    $('empty-state').textContent = tx(base.length ? '🔍 Sin resultados.' : estado.filtro === 'papelera' ? '🗑️ La papelera está vacía.' : '🐣 Aún no hay nada. Sé el primero.');
    const ini = (estado.pagina - 1) * ITEMS_POR_PAGINA;
    grid.replaceChildren(...estado.visibles.slice(ini, ini + ITEMS_POR_PAGINA).map(crearTarjeta));
    $('pagina-info').textContent = `${estado.pagina} / ${total}`;
    $('btn-anterior').disabled = estado.pagina <= 1;
    $('btn-siguiente').disabled = estado.pagina >= total;
    $('paginacion').style.display = total > 1 ? 'flex' : 'none';
}
$('btn-anterior').addEventListener('click', () => { estado.pagina--; mostrarPagina(); });
$('btn-siguiente').addEventListener('click', () => { estado.pagina++; mostrarPagina(); });

// Observer: los videos cargan solo cuando están por entrar en pantalla (ahorra datos y memoria).
const observador = new IntersectionObserver((entradas) => {
    entradas.forEach((en) => { if (en.isIntersecting) { en.target.src = en.target.dataset.src; observador.unobserve(en.target); } });
}, { rootMargin: '200px' });

// "Fachada": miniatura + botón play (+ nombre del sitio). El reproductor real (pesado) se crea solo al tocarla.
function fachada(miniatura, crearReproductor, etiqueta) {
    const b = el('button', { class: 'facade', 'aria-label': tx('Reproducir') }, icono('fas fa-play'),
        etiqueta ? el('span', { class: 'facade-label', text: etiqueta }) : null);
    // "miniatura" puede ser una URL o una promesa (las de Telegram hay que pedirlas con getFile).
    if (miniatura) Promise.resolve(miniatura).then((u) => { if (u) b.style.backgroundImage = `url("${u}")`; }).catch(() => {});
    b.addEventListener('click', () => b.replaceWith(crearReproductor()));
    return b;
}

// Tabla de proveedores: [patrón del link, función que devuelve la URL "embed" del reproductor].
// Cada web tiene su propia dirección de reproductor incrustable; por eso hay que traducir link -> embed.
// Para agregar otra web: añade una fila con su patrón y su URL de embed.
const EMBEDS = [
    [/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/,
        (m) => ({ src: `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1`, miniatura: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` })],
    [/vimeo\.com\/(?:.*\/)?(\d+)/, (m) => ({ src: `https://player.vimeo.com/video/${m[1]}?autoplay=1` })],
    [/(?:dailymotion\.com\/video\/|dai\.ly\/)([a-z0-9]+)/i,
        (m) => ({ src: `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1`, miniatura: `https://www.dailymotion.com/thumbnail/video/${m[1]}` })],
    [/twitch\.tv\/videos\/(\d+)/, (m) => ({ src: `https://player.twitch.tv/?video=v${m[1]}&parent=${location.hostname}&autoplay=true` })],
    [/(?:clips\.twitch\.tv\/|twitch\.tv\/\w+\/clip\/)([\w-]+)/, (m) => ({ src: `https://clips.twitch.tv/embed?clip=${m[1]}&parent=${location.hostname}&autoplay=true` })],
    [/tiktok\.com\/.*\/video\/(\d+)/, (m) => ({ src: `https://www.tiktok.com/embed/v2/${m[1]}` })],
    [/streamable\.com\/(?:e\/)?(\w+)/, (m) => ({ src: `https://streamable.com/e/${m[1]}` })],
    [/drive\.google\.com\/file\/d\/([\w-]+)/, (m) => ({ src: `https://drive.google.com/file/d/${m[1]}/preview` })],
    [/loom\.com\/share\/(\w+)/, (m) => ({ src: `https://www.loom.com/embed/${m[1]}` })],
    [/instagram\.com\/(?:p|reel|tv)\/([\w-]+)/, (m) => ({ src: `https://www.instagram.com/p/${m[1]}/embed` })],
    [/facebook\.com\/(?:.+\/videos\/|watch|reel\/)|fb\.watch\//,
        (m, url) => ({ src: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false` })]
];
function embedDe(url) {
    for (const [patron, armar] of EMBEDS) { const m = url.match(patron); if (m) return armar(m, url); }
    return null;
}
const crearIframe = (src, desconocido = false) => {
    const f = el('iframe', { src, allow: 'autoplay; fullscreen; picture-in-picture', loading: 'lazy' });
    // Webs desconocidas: "sandbox" limita lo que la página incrustada puede hacer (p. ej. no puede redirigir tu sitio).
    if (desconocido) f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox');
    return f;
};

function crearMedia(item, tipo) {
    const error = () => el('div', { class: 'media-error' }, icono('fas fa-ban'), el('span', { text: tx('No disponible') }));
    const esTg = item.url?.startsWith(FID_BASE);
    const url = esTg ? '' : urlMedia(item.url); // los de Telegram se resuelven más abajo, con una ruta fresca
    if (!esTg && !url) return error();
    if (tipo === 'video') { // archivo de video directo (.mp4, .webm...)
        // Con miniatura propia: se ve una imagen liviana y el video pesado solo se descarga al darle play.
        if (item.thumb) {
            const crearVideo = () => {
                const v = el('video', { controls: '', playsinline: '', autoplay: '' });
                v.addEventListener('error', () => v.replaceWith(error()));
                resolverMedia(item.url).then((u) => { v.src = u; }).catch(() => v.replaceWith(error()));
                return v;
            };
            return fachada(resolverMedia(item.thumb), crearVideo);
        }
        // Publicaciones viejas (sin miniatura): como antes, primer fotograma con "#t=0.1".
        const v = el('video', { controls: '', preload: 'metadata', playsinline: '' });
        v.addEventListener('error', () => v.replaceWith(error()));
        const listo = (u) => { v.dataset.src = u + '#t=0.1'; observador.observe(v); };
        if (esTg) resolverMedia(item.url).then(listo).catch(() => v.replaceWith(error())); else listo(url);
        return v;
    }
    if (tipo === 'imagen') {
        // La rejilla usa la miniatura (~480px) si existe; el archivo completo solo se baja en el lightbox.
        const img = el('img', { alt: item.titulo, loading: 'lazy' });
        img.addEventListener('error', () => img.replaceWith(error()));
        resolverMedia(item.thumb || item.url).then((u) => { if (u) img.src = u; else img.replaceWith(error()); }).catch(() => img.replaceWith(error()));
        return img;
    }
    // Cualquier otro link: primero buscamos un reproductor conocido...
    const emb = embedDe(url);
    if (emb) return fachada(emb.miniatura, () => crearIframe(emb.src), new URL(url).hostname.replace(/^www\./, ''));
    // ...y si la web no está en la tabla, intentamos incrustarla igual (click para cargar, dentro de un sandbox).
    // Algunas webs prohíben ser incrustadas: para eso cada tarjeta tiene el botón "Abrir original".
    return fachada(null, () => crearIframe(url, true), new URL(url).hostname.replace(/^www\./, ''));
}

// ---------- Reacciones con emojis ----------
// Cada persona tiene UNA reacción por publicación, guardada en el mapa "reac": { uid: tipo }.
// Guardamos un NOMBRE ("corazon"), no el emoji: así las reglas de Firestore comparan texto simple y nunca falla por un
// detalle invisible de Unicode. Los likes de antes (lista "likedBy") siguen contando como ❤️.
const REACCIONES = {
    corazon: { emoji: '❤️', texto: 'Me encanta' }, risa: { emoji: '😂', texto: 'Me divierte' }, sorpresa: { emoji: '😮', texto: 'Me sorprende' },
    triste: { emoji: '😢', texto: 'Me entristece' }, aplauso: { emoji: '👏', texto: 'Aplausos' }
};
function contarReacciones(item, uid) {
    const porUid = { ...(item.reac || {}) };
    for (const u of item.likedBy || []) if (!(u in porUid)) porUid[u] = 'corazon'; // los likes viejos cuentan como ❤️
    const porTipo = {};
    for (const t of Object.values(porUid)) if (t in REACCIONES) porTipo[t] = (porTipo[t] || 0) + 1;
    return { porTipo, total: Object.values(porTipo).reduce((a, b) => a + b, 0), mia: porUid[uid] in REACCIONES ? porUid[uid] : null };
}
async function reaccionar(item, tipo, col = 'galeria') { // col = en qué colección vive lo que se reacciona ('galeria' o 'novedades')
    if (!estado.user) return;
    const uid = estado.user.uid, ref = doc(db, col, item.id);
    const { mia } = contarReacciones(item, uid);
    const likeViejo = (item.likedBy || []).includes(uid);
    try {
        // Un like viejo vive en OTRO campo (likedBy): se quita aparte, así cada escritura toca un solo campo y las reglas son simples.
        if (likeViejo) await updateDoc(ref, { likedBy: arrayRemove(uid) });
        if (mia === tipo) { if (!likeViejo) await updateDoc(ref, { [`reac.${uid}`]: deleteField() }); } // tocar la misma reacción otra vez la quita
        else await updateDoc(ref, { [`reac.${uid}`]: tipo });
    } catch (e) { console.error(e); mostrarToast(tx('No se pudo registrar tu reacción') + cod(e), 'error'); }
}
const alternarLike = (item) => reaccionar(item, 'corazon'); // atajo F del lightbox

// Cierra la paleta abierta con pulsación larga cuando tocas fuera de ella.
document.addEventListener('click', (e) => document.querySelectorAll('.reac.abierto').forEach((r) => { if (!r.contains(e.target)) r.classList.remove('abierto'); }));

function crearReacciones(item, col = 'galeria') {
    const { porTipo, total, mia } = contarReacciones(item, estado.user?.uid);
    const top = Object.entries(porTipo).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => REACCIONES[t].emoji).join('');
    const cont = el('div', { class: 'reac' });
    // Botón principal: un toque = ❤️ (o quitar tu reacción). Muestra la tuya, o un corazón vacío.
    const btn = el('button', { type: 'button', class: 'like-btn' + (mia === 'corazon' ? ' liked' : mia ? ' reaccionado' : ''), 'aria-haspopup': 'true',
        title: mia ? tx('Tu reacción: {nombre}', { nombre: tx(REACCIONES[mia].texto) }) : tx('Reaccionar'), 'aria-label': tx('Reaccionar ({total} reacciones)', { total }) },
        mia ? el('span', { class: 'reac-mia', text: REACCIONES[mia].emoji }) : icono('far fa-heart'),
        top ? el('span', { class: 'reac-resumen', text: top }) : null, el('span', { text: String(total) }));
    let timer = null, largo = false;
    btn.addEventListener('click', (e) => { if (largo) { largo = false; e.preventDefault(); return; } reaccionar(item, mia && mia !== 'corazon' ? mia : 'corazon', col); });
    // En celular no existe "hover": una pulsación larga abre la paleta.
    btn.addEventListener('touchstart', () => { largo = false; timer = setTimeout(() => { largo = true; cont.classList.add('abierto'); }, 450); }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach((t) => btn.addEventListener(t, () => clearTimeout(timer), { passive: true }));
    btn.addEventListener('contextmenu', (e) => e.preventDefault()); // la pulsación larga no debe abrir el menú del navegador
    // La paleta se muestra con CSS al pasar el mouse o al enfocar con teclado (:hover / :focus-within): sin JS extra y accesible.
    const paleta = el('div', { class: 'reac-paleta', role: 'group', 'aria-label': tx('Elige una reacción') },
        el('div', { class: 'reac-caja' }, ...Object.entries(REACCIONES).map(([tp, r]) =>
            el('button', { type: 'button', class: 'reac-op', title: tx(r.texto), 'aria-label': tx(r.texto), 'aria-pressed': String(mia === tp), text: r.emoji, onclick: () => reaccionar(item, tp, col) }))));
    cont.append(btn, paleta);
    return cont;
}

// Botón de acción de tarjeta: "title" para el mouse y "aria-label" para lectores de pantalla.
const btnAccion = (clase, etiqueta, ico, onclick) =>
    el('button', { class: `card-btn ${clase}`, title: tx(etiqueta), 'aria-label': tx(etiqueta), onclick }, icono(ico));

function crearTarjeta(item) {
    const tipo = detectarTipo(item.url, item.tipo);
    const enPapelera = estado.filtro === 'papelera';
    const puedeGestionar = esAdmin() || item.uid === estado.user?.uid; // la UI solo muestra; las reglas son las que mandan
    const media = el('div', { class: 'card-media' },
        el('div', { class: 'card-badges' },
            esNuevo(item) ? el('span', { class: 'card-badge nuevo', text: tx('Nuevo') }) : null, // el() ignora los null
            el('span', { class: 'card-badge', text: tx(tipo === 'imagen' ? 'Imagen' : 'Video') })),
        crearMedia(item, tipo));
    if (tipo === 'imagen') {
        const abrir = () => abrirLightbox(estado.imagenes.findIndex((i) => i.id === item.id));
        media.addEventListener('click', abrir);
        // Accesible: se enfoca con Tab y se abre con Enter o Espacio, igual que con el mouse.
        media.setAttribute('role', 'button'); media.tabIndex = 0;
        media.setAttribute('aria-label', tx('Ver «{titulo}» en grande', { titulo: item.titulo }));
        media.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } });
    }

    const acciones = el('div', { class: 'card-actions' });
    if (enPapelera) {
        acciones.append(
            btnAccion('restore', 'Restaurar', 'fas fa-rotate-left', () => restaurar(item)),
            btnAccion('delete', 'Eliminar para siempre', 'fas fa-trash', () => eliminarDefinitivo(item)));
    } else {
        acciones.append(
            btnAccion('download', 'Descargar', 'fas fa-download', (e) => descargar(e, item, tipo)),
            btnAccion('share', 'Compartir', 'fas fa-share-nodes', () => compartir(item)),
            btnAccion('comment', 'Comentarios', 'far fa-comment', () => abrirComentarios(item)),
            ...(estado.user && item.uid === estado.user.uid ? [] : [btnAccion('report', 'Reportar', 'far fa-flag', () => abrirReporte({ tipo: 'publicacion', objetoId: item.id, titulo: item.titulo }))])); // no se reporta lo propio
        // Para videos de otras webs: abrir el original (por si esa web bloquea el reproductor incrustado).
        if (!['imagen', 'video'].includes(tipo)) {
            acciones.append(el('a', { class: 'card-btn', title: tx('Abrir original'), 'aria-label': tx('Abrir original'), href: urlMedia(item.url), target: '_blank', rel: 'noopener noreferrer' }, icono('fas fa-external-link-alt')));
        }
        if (puedeGestionar) {
            acciones.append(
                btnAccion('edit', 'Editar título', 'fas fa-pen', () => editarTitulo(item)),
                btnAccion('delete', 'Mover a la papelera', 'fas fa-trash', () => enviarAPapelera(item)));
        }
    }

    const btnLike = crearReacciones(item);
    // <article> en vez de <div>: es una unidad de contenido independiente, y los lectores de pantalla la anuncian como tal.
    return el('article', { class: 'card' + (enPapelera ? ' en-papelera' : ''), 'data-id': item.id, 'aria-label': item.titulo }, media, acciones,
        el('div', { class: 'card-title' }, el('span', { class: 'card-title-text', text: item.titulo }),
            item.tomada ? el('time', { class: 'card-fecha', datetime: new Date(item.tomada).toISOString(), text: fmtFecha(item.tomada) }) : null, // cuándo se tomó la foto
            btnLike));
}

// Editar título: reusa el modal de texto. Las reglas solo lo permiten al dueño o al admin.
async function editarTitulo(item) {
    const nuevo = await pedirTexto('Editar título', 'text', 'Título', item.titulo);
    if (nuevo === null || nuevo === '' || nuevo === item.titulo) return;
    if (nuevo.length > 50) return mostrarToast('El título puede tener hasta 50 caracteres', 'warning');
    try { await updateDoc(doc(db, 'galeria', item.id), { titulo: nuevo }); mostrarToast('Título actualizado', 'success'); }
    catch (e) { console.error(e); mostrarToast(tx('No tienes permiso para editar esto') + cod(e), 'error'); }
}

// Papelera: "borrar" solo marca borrado:true (se puede deshacer). El borrado real es solo del admin y desde la papelera.
async function enviarAPapelera(item) {
    const msg = esAdmin() ? 'Irá a la papelera y podrás restaurarla.' : 'Se quitará de la galería.';
    if (!(await confirmar('Mover a la papelera', msg, 'Mover'))) return;
    try { await updateDoc(doc(db, 'galeria', item.id), { borrado: true }); mostrarToast('Movida a la papelera', 'success'); }
    catch (e) { console.error(e); mostrarToast(tx('No tienes permiso para hacer esto') + cod(e), 'error'); }
}
async function restaurar(item) {
    try { await updateDoc(doc(db, 'galeria', item.id), { borrado: false }); mostrarToast('Publicación restaurada', 'success'); }
    catch (e) { console.error(e); mostrarToast(tx('Solo el admin puede restaurar') + cod(e), 'error'); }
}
async function eliminarDefinitivo(item) {
    if (!(await confirmar('Eliminar para siempre', 'Esta acción no se puede deshacer.'))) return;
    try { await deleteDoc(doc(db, 'galeria', item.id)); mostrarToast('Eliminada para siempre', 'success'); }
    catch (e) { console.error(e); mostrarToast(tx('Solo el admin puede eliminar para siempre') + cod(e), 'error'); }
}

// Enlace directo: https://tu-sitio/#p/<id>. El "#" no recarga la página ni viaja al servidor, solo lo lee este script.
async function compartir(item) {
    const link = `${location.origin}${location.pathname}#p/${item.id}`;
    // En celular (y en algunos navegadores) abre el menú nativo: WhatsApp, Telegram, correo...
    // Si no existe, o fallara, se copia el enlace como antes.
    if (navigator.share) {
        try { await navigator.share({ title: item.titulo, text: tx('«{titulo}» en Pollita Feliz', { titulo: item.titulo }), url: link }); return; }
        catch (e) { if (e.name === 'AbortError') return; } // cerró el menú a propósito: no insistimos
    }
    try { await navigator.clipboard.writeText(link); mostrarToast('Enlace copiado', 'success'); }
    catch { window.prompt(tx('Copia este enlace:'), link); } // si el navegador no deja usar el portapapeles
}
const leerHash = () => (location.hash.match(/^#p\/([\w-]+)$/) || [])[1] || null;
function irAPublicacion(id = leerHash()) {
    const item = id && estado.items.find((i) => i.id === id && !i.borrado);
    if (!item) { // no está entre las cargadas: se pide suelta (y si existe, se vuelve a intentar)
        if (id) asegurarItem(id).then((it) => { if (it && !it.borrado) irAPublicacion(id); });
        return;
    }
    if (item.album && !albumesPub.listo) return;
    if (item.album && !albumExiste(item.album) && albumesPub.hayMas && !albumesPub.faltan.has(item.album)) { asegurarAlbum(item.album).then(() => irAPublicacion(id)); return; } // su álbum puede estar fuera de los cargados // todavía no sabemos si su álbum existe: se reintenta cuando lleguen los álbumes
    if (item.album && albumExiste(item.album)) { if (albumActivoId !== item.album || estado.vista !== 'albumes') { albumActivoId = item.album; cambiarVista('albumes', true); } } // la publicación está en un álbum: se abre ese álbum
    else if (albumActivoId || estado.vista !== 'publico') cambiarVista('publico');
    estado.filtro = 'todo'; estado.busqueda = ''; $('buscador').value = ''; marcarFiltro();
    mostrarPagina(); // primero para calcular "visibles", luego saltamos a la página que contiene la publicación
    estado.pagina = Math.floor(estado.visibles.findIndex((i) => i.id === id) / ITEMS_POR_PAGINA) + 1;
    mostrarPagina();
    if (detectarTipo(item.url, item.tipo) === 'imagen') abrirLightbox(estado.imagenes.findIndex((i) => i.id === id));
    else { // los videos no se abren en el lightbox: se centran en pantalla y destellan
        const card = document.querySelector(`[data-id="${CSS.escape(id)}"]`);
        card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card?.classList.add('destacada'); setTimeout(() => card?.classList.remove('destacada'), 2500);
    }
}
window.addEventListener('hashchange', () => irAPublicacion());

async function descargar(e, item, tipo) {
    e.stopPropagation();
    const url = await resolverMedia(item.url).catch(() => '');
    if (!url) return mostrarToast('Archivo no disponible', 'error'); // evita abrir una pestaña en blanco
    if (tipo === 'youtube' || tipo === 'vimeo' || tipo === 'enlace') { window.open(url, '_blank', 'noopener'); return; }
    try {
        const resp = await fetch(url), blob = await resp.blob();
        const ext = extensionDe(blob.type || resp.headers?.get?.('content-type'), url, tipo);  // el tipo real del archivo decide la extensión
        const a = el('a', { href: URL.createObjectURL(blob), download: `${nombreSeguro(item.titulo)}.${ext}` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000); // revocar al instante cancelaría la descarga en algunos navegadores
        mostrarToast('Descarga iniciada', 'success');
    } catch { window.open(url, '_blank', 'noopener'); } // si CORS bloquea, abrimos el archivo directo
}

// ---------- Lightbox ----------
// Transición "la foto vuela": la miniatura de la tarjeta se agranda hasta el lightbox (y al revés al cerrar).
// Usa la View Transitions API: el navegador toma una "foto" del antes y del después y anima entre ambas.
// Si el navegador no la tiene, o la persona pidió menos movimiento, simplemente se abre sin animación.
const imgDeTarjeta = (id) => id ? document.querySelector(`[data-id="${CSS.escape(id)}"] .card-media img`) : null;
function conTransicion(origen, cambio, origenDespues = false) {
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return cambio();
    const html = document.documentElement;
    html.classList.add('vt'); // apaga el fundido normal del lightbox mientras dura la transición
    // Dos elementos no pueden tener el mismo view-transition-name a la vez: por eso el nombre se pone y se quita en el momento justo.
    if (origen && !origenDespues) origen.style.viewTransitionName = 'foto';
    const t = document.startViewTransition(() => {
        if (origen) origen.style.viewTransitionName = origenDespues ? 'foto' : '';
        cambio();
    });
    t.finished.finally(() => { html.classList.remove('vt'); if (origen) origen.style.viewTransitionName = ''; });
}
function abrirLightbox(i) {
    if (i < 0) return;
    estado.lbIdx = i; estado.foco = document.activeElement; // recordamos dónde estaba el foco para devolverlo al cerrar
    conTransicion(imgDeTarjeta(estado.imagenes[i].id), () => {
        pintarLightbox();
        $('lightbox').classList.add('active'); document.body.style.overflow = 'hidden';
        $('lightbox-close').focus();
    });
}
function cerrarLightbox() {
    // Si navegaste a una foto de otra página, su tarjeta no existe y se cierra sin animar.
    conTransicion(imgDeTarjeta(estado.imagenes[estado.lbIdx]?.id), () => {
        $('lightbox').classList.remove('active'); document.body.style.overflow = '';
        history.replaceState(null, '', location.pathname + location.search); // quita el #p/... de la dirección
        estado.foco?.focus?.();
    }, true);
}
function pintarLightbox() {
    const img = estado.imagenes[estado.lbIdx]; if (!img) return;
    $('lightbox-img').classList.remove('zoom'); // cada imagen empieza sin zoom
    $('lightbox-img').alt = img.titulo;
    history.replaceState(null, '', `#p/${img.id}`); // la dirección siempre apunta a la foto que estás viendo (se puede compartir)
    resolverMedia(img.url).then((u) => { if (estado.imagenes[estado.lbIdx] === img) $('lightbox-img').src = u; }).catch(() => mostrarToast('No se pudo cargar la imagen', 'error'));
    $('lightbox-titulo').textContent = img.titulo;
    $('lightbox-counter').textContent = `${estado.lbIdx + 1} / ${estado.imagenes.length}${img.tomada ? ` · ${fmtFecha(img.tomada)}` : ''}`;
}
// El módulo evita índices negativos al retroceder desde la primera imagen.
const moverLB = (d) => { const n = estado.imagenes.length; if (!n) return; estado.lbIdx = (estado.lbIdx + d + n) % n; pintarLightbox(); };
$('lightbox-close').addEventListener('click', cerrarLightbox);
$('lightbox-next').addEventListener('click', (e) => { e.stopPropagation(); moverLB(1); });
$('lightbox-prev').addEventListener('click', (e) => { e.stopPropagation(); moverLB(-1); });
$('lightbox').addEventListener('click', (e) => { if (e.target === $('lightbox')) cerrarLightbox(); });

// Zoom: clic en la imagen la amplía hacia el punto tocado; otro clic la reduce.
$('lightbox-img').addEventListener('click', (e) => {
    const im = e.currentTarget, r = im.getBoundingClientRect();
    im.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`;
    im.classList.toggle('zoom');
});
// Swipe: deslizar más de 50px cambia de imagen (se ignora con zoom para no estorbar).
let toqueX = null;
$('lightbox').addEventListener('touchstart', (e) => { toqueX = e.touches[0].clientX; }, { passive: true });
$('lightbox').addEventListener('touchend', (e) => {
    if (toqueX === null || $('lightbox-img').classList.contains('zoom')) return;
    const dx = e.changedTouches[0].clientX - toqueX; toqueX = null;
    if (Math.abs(dx) > 50) moverLB(dx < 0 ? 1 : -1);
});

// UN solo listener de teclado: más fácil de razonar.
document.addEventListener('keydown', (e) => {
    const lbAbierto = $('lightbox').classList.contains('active');
    const ayudaAbierta = $('atajos-modal').classList.contains('active');
    const escribiendo = /^(input|textarea|select)$/i.test(e.target.tagName);
    if (e.key === 'Escape') { // cierra lo que esté más "arriba"
        if (cerrarPrivTop()) { /* se cerró un modal de los álbumes privados */ }
        else if ($('editor-modal').classList.contains('active')) cerrarEditor();
        else if ($('pin-modal').classList.contains('active')) $('pin-modal-cancel').click();
        else if ($('confirm-modal').classList.contains('active')) $('confirm-modal-cancel').click();
        else if (ayudaAbierta) $('atajos-modal').classList.remove('active');
        else if ($('tutorial-modal').classList.contains('active')) cerrarTutorial();
        else if (lbAbierto) cerrarLightbox();
        else $('modal-subida').classList.remove('active');
    }
    if (lbAbierto && e.key === 'ArrowRight') moverLB(1);
    if (lbAbierto && e.key === 'ArrowLeft') moverLB(-1);
    // Atajos de una sola tecla. Solo si NO estás escribiendo en un campo y sin Ctrl/Alt/Cmd,
    // para no pisar los atajos del navegador (Ctrl+C copia texto, no el enlace).
    if (!escribiendo && !e.ctrlKey && !e.altKey && !e.metaKey) {
        const img = lbAbierto ? estado.imagenes[estado.lbIdx] : null;
        if (e.key === '?') $('atajos-modal').classList.toggle('active');
        else if (e.key === '/') { e.preventDefault(); $('buscador').focus(); }
        else if (img && e.key.toLowerCase() === 'f') alternarLike(img);
        else if (img && e.key.toLowerCase() === 'c') compartir(img);
        else if (img && e.key.toLowerCase() === 'd') descargar({ stopPropagation() {} }, img, 'imagen'); // descargar() espera un evento: le pasamos uno de mentira
    }
    // Trampa de foco: con Tab el foco da vueltas entre los 3 botones y no se escapa a la página de atrás.
    if (lbAbierto && !ayudaAbierta && e.key === 'Tab') {
        const f = ['lightbox-close', 'lightbox-prev', 'lightbox-next'].map($);
        const i = f.indexOf(document.activeElement);
        e.preventDefault();
        f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
});

// ---------- Subida ----------
// Subida directa: Telegram para archivos de hasta 20MB, Catbox para los más grandes.
async function comprimirImagen(file, maxW = 1920, q = 0.85) {
    if (file.type === 'image/gif') return file; // el canvas rompería la animación
    const bmp = await createImageBitmap(file);
    const esc = Math.min(1, maxW / bmp.width); // min(1,…) evita agrandar imágenes chicas
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * esc); c.height = Math.round(bmp.height * esc);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
    return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
}

// XMLHttpRequest (no fetch) porque fetch no reporta el progreso de subida.
function enviarConProgreso(url, formData, onProgress, headers = {}, ctl = {}) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        ctl.xhr = xhr; // quien llama puede guardar "ctl" y hacer ctl.xhr.abort() para cancelar la subida en curso
        xhr.open('POST', url);
        for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
        xhr.onerror = () => reject(new Error('Sin conexión'));
        xhr.onabort = () => reject(new Error('Cancelado'));
        xhr.onload = () => resolve(xhr.responseText); // quien llama revisa si la respuesta es válida
        xhr.send(formData);
    });
}

// Se sube al Worker (NO a Telegram directo): el Worker guarda el token y nos devuelve el file_id.
// Mandamos el "token de sesión" de Firebase para que el Worker sepa que quien sube es un usuario de ESTE sitio.
async function subirATelegram(file, onProgress, ctl = {}) {
    if (!auth.currentUser) throw new Error('Aún no hay sesión. Recarga la página.');
    const idToken = await auth.currentUser.getIdToken();
    const fd = new FormData();
    fd.append('file', file);
    let data;
    try { data = JSON.parse(await enviarConProgreso(`${WORKER_BASE}/upload`, fd, onProgress, { Authorization: `Bearer ${idToken}` }, ctl)); }
    catch { throw new Error('Respuesta inválida del servidor de subida'); }
    if (!data.fileId) throw new Error(data.error || 'No se obtuvo el file_id');
    return { url: FID_BASE + data.fileId, tipo: file.type.startsWith('image/') ? 'imagen' : 'video' };
}

async function subirACatbox(file, onProgress, ctl = {}) {
    const fd = new FormData();
    fd.append('reqtype', 'fileupload');
    fd.append('fileToUpload', file);
    const url = (await enviarConProgreso('https://catbox.moe/user/api.php', fd, onProgress, {}, ctl)).trim();
    if (!url.startsWith('https://')) throw new Error('Catbox no devolvió una URL válida');
    return { url, tipo: file.type.startsWith('image/') ? 'imagen' : 'video' };
}

// Telegram solo permite que un bot descargue archivos de hasta 20MB; lo más grande va a Catbox.
const subirArchivo = (file, p, ctl) => file.size <= 20 * 1024 * 1024 ? subirATelegram(file, p, ctl) : subirACatbox(file, p, ctl);

// Miniatura (~480px) de una imagen o de un fotograma de video. Se sube aparte y la rejilla usa ESTA:
// una foto de 4MB pasa a pesar ~40KB en la galería, y el original solo se baja al abrir el lightbox.
function fotogramaDeVideo(file) {
    return new Promise((resolve, reject) => {
        const v = document.createElement('video');
        const urlTmp = URL.createObjectURL(file);
        const limpiar = () => URL.revokeObjectURL(urlTmp);
        v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = urlTmp;
        v.onloadeddata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); }; // un poco adentro: el fotograma 0 suele ser negro
        v.onseeked = () => createImageBitmap(v).then((b) => { limpiar(); resolve(b); }).catch((e) => { limpiar(); reject(e); });
        v.onerror = () => { limpiar(); reject(new Error('No se pudo leer el video')); };
        setTimeout(() => { limpiar(); reject(new Error('Tiempo agotado')); }, 8000);
    });
}
// Miniatura (~480px) de una imagen o de un fotograma de video, como Blob JPEG (o null si no se puede).
async function miniaturaBlob(file, incluirGif = false) {
    if (file.type === 'image/gif' && !incluirGif) return null; // un GIF sin animar pierde la gracia: en la galería pública se usa el original
    const fuente = file.type.startsWith('image/') ? await createImageBitmap(file) : await fotogramaDeVideo(file);
    const esc = Math.min(1, 480 / fuente.width);
    const c = document.createElement('canvas');
    c.width = Math.round(fuente.width * esc); c.height = Math.round(fuente.height * esc);
    c.getContext('2d').drawImage(fuente, 0, 0, c.width, c.height);
    return await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
}
async function subirMiniatura(file, ctl = {}) {
    const blob = await miniaturaBlob(file);
    if (!blob) return null;
    return (await subirATelegram(new File([blob], 'miniatura.jpg', { type: 'image/jpeg' }), () => {}, ctl)).url;
}

/* ==== utilidades puras (no tocan la página: se pueden probar sin navegador) ==== */
// Huella digital (SHA-256) de un archivo: dos archivos idénticos dan SIEMPRE la misma huella.
// DECISIÓN DE DISEÑO (trade-off intencional): en archivos de más de 20 MB no se lee todo, para no bloquear el navegador ni gastar
// memoria; se usa tamaño + primer y último MB. Es una huella probabilística para avisar de duplicados, no una garantía de integridad.
async function huella(file) {
    const LIM = 20 * 1024 * 1024, MB = 1024 * 1024;
    const completo = file.size <= LIM;
    const datos = completo ? await file.arrayBuffer() : await new Blob([String(file.size), file.slice(0, MB), file.slice(-MB)]).arrayBuffer();
    const h = await crypto.subtle.digest('SHA-256', datos);
    return (completo ? '' : 'p:') + [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Lee la fecha de captura (EXIF "DateTimeOriginal") de un JPEG. Un JPEG es una cadena de bloques ("marcadores"):
// buscamos el bloque APP1 que empieza con "Exif" y dentro, siguiendo punteros, la etiqueta 0x9003.
function leerExif(v) {
    if (v.getUint16(0) !== 0xFFD8) return null;                      // todo JPEG empieza con FFD8
    let o = 2;
    while (o + 4 < v.byteLength) {
        const marca = v.getUint16(o), largo = v.getUint16(o + 2);
        if (marca === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) { // bloque APP1 con la palabra "Exif"
            const t = o + 10;                                        // aquí empieza el encabezado TIFF; todos los punteros son relativos a este punto
            const le = v.getUint16(t) === 0x4949;                    // "II" = little-endian, "MM" = big-endian
            const u16 = (p) => v.getUint16(p, le), u32 = (p) => v.getUint32(p, le);
            const buscar = (ifd, etiqueta) => {                      // un IFD es una tabla: 2 bytes de cantidad + entradas de 12 bytes
                const n = u16(ifd);
                for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === etiqueta) return e; }
                return null;
            };
            const punt = buscar(t + u32(t + 4), 0x8769);             // etiqueta que apunta al sub-bloque "Exif"
            if (punt === null) return null;
            const ex = t + u32(punt + 8);
            const e = buscar(ex, 0x9003) ?? buscar(ex, 0x9004);      // fecha original de captura, o la de digitalización
            if (e === null) return null;
            const pos = t + u32(e + 8);
            let s = ''; for (let i = 0; i < 19; i++) s += String.fromCharCode(v.getUint8(pos + i));   // "AAAA:MM:DD HH:MM:SS"
            const m = s.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/);
            const ms = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null;
            return ms && ms > Date.UTC(1990, 0, 1) && ms < Date.now() + 864e5 ? ms : null;   // descarta fechas absurdas (cámaras sin reloj ajustado)
        }
        if ((marca & 0xFF00) !== 0xFF00) break;                      // ya no son marcadores: no hay EXIF
        o += 2 + largo;
    }
    return null;
}

// Fecha en que se TOMÓ la foto o el video: EXIF si existe; si no, la fecha del archivo, pero solo si no es de "hace un momento"
// (una captura pegada del portapapeles dice "ahora", y eso no es cuándo se tomó nada).
async function fechaDeToma(file) {
    if (file.__tomada !== undefined) return file.__tomada; // un archivo ya editado: la edición borra el EXIF, así que la fecha se guardó antes
    try { if (file.type === 'image/jpeg') { const f = leerExif(new DataView(await file.slice(0, 131072).arrayBuffer())); if (f) return f; } }
    catch { /* EXIF dañado o cortado: seguimos con el respaldo */ }
    return Date.now() - file.lastModified > 5 * 60 * 1000 ? file.lastModified : null;
}

// ---- Geometría del editor de imágenes (rotar, voltear, recortar con zoom) ----
const acotar = (v, a, b) => Math.min(b, Math.max(a, v));
// "ed" = { rot: 0..3 (cuartos de vuelta), flip, aspecto (ancho/alto o null = el original), zoom (>=1), px, py (desplazamiento, como fracción del marco) }
function geometria(bmp, ed, W, H) {
    const impar = ed.rot % 2 === 1;
    const rw = impar ? bmp.height : bmp.width, rh = impar ? bmp.width : bmp.height;  // medidas de la imagen YA girada
    const s = Math.max(W / rw, H / rh) * ed.zoom;       // escala "cover": la imagen siempre llena el marco, sin dejar huecos
    return { rw, rh, s, mx: Math.max(0, (rw * s - W) / 2), my: Math.max(0, (rh * s - H) / 2) };  // cuánto se puede mover sin mostrar bordes vacíos
}
// Dibuja la imagen del editor dentro de un lienzo W x H, que es el marco del recorte. Sirve para la vista previa Y para exportar.
function renderizar(ctx, bmp, ed, W, H) {
    const g = geometria(bmp, ed, W, H);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2 + acotar(ed.px * W, -g.mx, g.mx), H / 2 + acotar(ed.py * H, -g.my, g.my));
    if (ed.flip) ctx.scale(-1, 1);       // las transformaciones se aplican EN ORDEN: voltear antes de girar hace que "voltear" sea siempre horizontal en pantalla
    ctx.rotate(ed.rot * Math.PI / 2);
    ctx.scale(g.s, g.s);
    ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
    ctx.restore();
}
// Tamaño en píxeles del resultado: el marco más grande de esa proporción que cabe en la imagen, dividido por el zoom (sin agrandar nada).
function medidasExport(bmp, ed) {
    const impar = ed.rot % 2 === 1;
    const rw = impar ? bmp.height : bmp.width, rh = impar ? bmp.width : bmp.height;
    const A = ed.aspecto || rw / rh;
    let W = rw, H = rw / A;
    if (H > rh) { H = rh; W = rh * A; }
    W /= ed.zoom; H /= ed.zoom;
    const k = Math.min(1, 4096 / Math.max(W, H));   // tope de seguridad: nunca más de 4096 px por lado
    return [Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k))];
}

// ---- Nombre y extensión de un archivo descargado ----
// La extensión sale del TIPO REAL del contenido (image/jpeg -> jpg), no de la dirección: las fotos ahora se sirven desde
// ".../file/<código>", que no termina en ".jpg", y mirar lo que hay tras el último punto daba basura.
const EXT_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/ogg': 'ogv' };
const EXT_CONOCIDAS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'mp4', 'webm', 'mov', 'ogv'];
function extensionDe(mime, url = '', tipo = '') {
    const porMime = EXT_MIME[String(mime || '').split(';')[0].trim().toLowerCase()];
    if (porMime) return porMime;                                  // 1) el tipo del contenido manda
    let ruta = ''; try { ruta = new URL(url, 'http://localhost').pathname; } catch { /* sin URL válida */ }
    const m = ruta.match(/\.([a-z0-9]{2,5})$/i);                  // 2) si no, la extensión de la RUTA (nunca del dominio ni de lo que va tras "?")
    if (m && EXT_CONOCIDAS.includes(m[1].toLowerCase())) return m[1].toLowerCase();
    return tipo === 'video' ? 'mp4' : 'jpg';                      // 3) último recurso, según lo que sabemos de la publicación
}
// Deja letras (con tildes y ñ) y números; lo demás pasa a "_". Así el título nunca rompe el nombre del archivo.
const nombreSeguro = (t) => String(t || '').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'archivo';
/* ==== fin utilidades puras ==== */

// ---------- Cola de subida ----------
// Cada archivo (o link) es un "trabajo" con su propio estado y su propia barra:
//   espera -> subiendo -> ok | error | cancelado | duplicado (necesita tu decisión)
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
let ultimaPublicacion = 0; // las reglas exigen ~3s entre publicaciones (anti-spam)
const TEXTO_ESTADO = { espera: 'En espera', subiendo: 'Subiendo…', ok: 'Listo', error: 'Error', cancelado: 'Cancelado', duplicado: 'Duplicado' };

function crearJob(origen, indice) {
    return { ...origen, indice, estado: 'espera', progreso: 0, msg: '', ctl: {}, forzar: false,
        nombre: origen.link ? new URL(origen.link).hostname : `${origen.file.name} · ${(origen.file.size / 1048576).toFixed(1)} MB` };
}
const btnCola = (etiqueta, contenido, onclick) =>
    el('button', { type: 'button', class: 'cola-btn', title: tx(etiqueta), 'aria-label': tx(etiqueta), onclick }, typeof contenido === 'string' ? tx(contenido) : contenido); // type="button": dentro de un <form> el valor por defecto sería "submit"

function botonesFila(job) {
    if (['espera', 'subiendo'].includes(job.estado)) return [btnCola('Cancelar', icono('fas fa-xmark'), () => cancelarJob(job))];
    if (['error', 'cancelado'].includes(job.estado)) return [btnCola('Reintentar', icono('fas fa-rotate-right'), () => reintentarJob(job))];
    if (job.estado === 'duplicado') return [
        btnCola('Subir igual', 'Subir igual', () => { job.forzar = true; reintentarJob(job); }),
        btnCola('Omitir', icono('fas fa-xmark'), () => cancelarJob(job))];
    return [];
}
function pintarFila(job) {
    if (!job.fila) {   // la fila se crea una vez; después solo se actualizan sus partes (pintar de nuevo cada % haría parpadear los botones)
        job.estadoEl = el('span', { class: 'cola-estado' });
        job.barra = el('div', { class: 'cola-barra-fill' });
        job.acciones = el('span', { class: 'cola-acciones' });
        job.fila = el('li', { class: 'cola-fila' },
            el('div', { class: 'cola-linea' }, el('span', { class: 'cola-nombre', text: job.nombre }), job.estadoEl, job.acciones),
            el('div', { class: 'cola-barra' }, job.barra));
        $('cola-subida').append(job.fila);
    }
    job.fila.dataset.estado = job.estado;
    job.barra.style.width = `${job.estado === 'ok' ? 100 : job.progreso}%`;
    job.estadoEl.textContent = job.estado === 'subiendo' ? `${job.progreso}%` : (job.msg ? tx(job.msg, job.msgVars) : tx(TEXTO_ESTADO[job.estado]));
    if (job.estadoBotones !== job.estado) { job.acciones.replaceChildren(...botonesFila(job)); job.estadoBotones = job.estado; }
}
function actualizarBoton() {
    const b = $('btn-submit');
    const fallidos = estado.cola.filter((j) => j.estado === 'error').length;
    b.disabled = estado.subiendo;
    if (estado.subiendo) b.textContent = tx('Subiendo {n}/{total}…', { n: estado.cola.filter((j) => j.estado === 'ok').length + 1, total: estado.cola.filter((j) => j.estado !== 'cancelado').length });
    else b.textContent = fallidos ? tx('Reintentar fallidos ({n})', { n: fallidos }) : tx(estado.destino ? 'Cifrar y subir' : 'Publicar');
}
function limpiarCola() { estado.cola = []; $('cola-subida').replaceChildren(); $('previas').hidden = false; actualizarBoton(); }

function cancelarJob(job) {
    job.estado = 'cancelado'; job.msg = '';
    job.ctl.xhr?.abort();   // si estaba subiendo, corta la subida en curso
    pintarFila(job); actualizarBoton();
}
function reintentarJob(job) {
    job.estado = 'espera'; job.msg = ''; job.progreso = 0;
    pintarFila(job); actualizarBoton();
    if (!estado.subiendo) procesarCola();
}

async function subirJob(job) {
    const n = estado.cola.length;
    job.estado = 'subiendo'; job.progreso = 0; job.msg = ''; pintarFila(job);
    const abortado = () => job.estado === 'cancelado'; // la persona pudo cancelar mientras esperábamos algo asíncrono
    try {
        if (job.destino) {   // álbum privado: otro camino (cifrar, subir, guardar dentro del álbum)
            await subirPrivado(job, abortado);
            if (abortado()) return;
            ultimaPublicacion = Date.now(); job.estado = 'ok'; job.progreso = 100; pintarFila(job);
            return;
        }
        let url, tipo, thumb = null;
        if (job.link) { url = job.link; tipo = 'enlace'; }
        else {
            // 1) Huella y fecha de toma (se calculan una sola vez por archivo, aunque se reintente)
            if (!job.hash) { job.hash = await huella(job.file); job.tomada = await fechaDeToma(job.file); }
            if (abortado()) return;
            // 2) ¿Duplicado? Misma huella que una publicación existente o que otro archivo ya subido en esta tanda.
            if (!job.forzar) {
                const igual = estado.items.find((i) => i.hash === job.hash && !i.borrado)
                    || estado.cola.find((j) => j !== job && j.hash === job.hash && j.estado === 'ok');
                if (igual) { job.estado = 'duplicado'; job.msg = igual.titulo ? 'Ya existe «{titulo}»' : 'Repetido en esta tanda'; job.msgVars = { titulo: igual.titulo }; pintarFila(job); return; }
            }
            // 3) Subir
            const file = job.file.type.startsWith('image/') ? await comprimirImagen(job.file) : job.file;
            if (abortado()) return;
            ({ url, tipo } = await subirArchivo(file, (p) => { job.progreso = p; pintarFila(job); }, job.ctl));
            if (abortado()) return;
            thumb = await subirMiniatura(file, job.ctl).catch(() => null); // si falla la miniatura, se publica igual sin ella
            if (abortado()) return;
        }
        await esperar(Math.max(0, ultimaPublicacion + 3500 - Date.now())); // respeta el cooldown de las reglas
        if (abortado()) return;
        // writeBatch = dos escrituras atómicas: la publicación + la marca "última subida" de este usuario.
        const batch = writeBatch(db);
        batch.set(doc(collection(db, 'galeria')), {
            titulo: n > 1 ? `${estado.titulo} (${job.indice + 1})` : estado.titulo, url, tipo,
            uid: estado.user.uid, fecha: serverTimestamp(), likedBy: [],
            ...(thumb ? { thumb } : {}), ...(job.hash ? { hash: job.hash } : {}), ...(job.tomada ? { tomada: job.tomada } : {}), ...(job.album ? { album: job.album } : {})
        });
        batch.set(doc(db, 'limites', estado.user.uid), { ultima: serverTimestamp() });
        await batch.commit();
        ultimaPublicacion = Date.now();
        job.estado = 'ok'; job.progreso = 100;
    } catch (err) {
        if (abortado()) return; // abort() hace fallar la subida a propósito: no es un error
        console.error(err); job.estado = 'error'; job.msg = err.message;
    }
    pintarFila(job);
}

async function procesarCola() {
    estado.subiendo = true; actualizarBoton();
    let job;
    while ((job = estado.cola.find((j) => j.estado === 'espera'))) await subirJob(job); // uno por uno: más estable
    estado.subiendo = false; actualizarBoton();
    const ok = estado.cola.filter((j) => j.estado === 'ok').length;
    const sinResolver = estado.cola.filter((j) => ['error', 'duplicado'].includes(j.estado)).length; // lo cancelado ya fue decisión tuya
    if (!sinResolver) {
        if (ok) mostrarToast(ok > 1 ? tx('{n} publicados con éxito', { n: ok }) : 'Publicado con éxito', 'success');
        $('modal-subida').classList.remove('active'); resetForm();
    } else mostrarToast(tx('Se publicaron {ok} de {total}. Revisa los que quedaron en la lista.', { ok, total: estado.cola.length }), 'warning');
}

$('form-subida').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (estado.subiendo) return; // evita doble clic = doble publicación
    const titulo = $('video-titulo').value.trim();
    if (!titulo && !estado.destino) return mostrarToast('El título es obligatorio', 'warning'); // en privado no hay título: se usa el nombre del archivo
    // Sin sesión no hay uid, y sin uid las reglas no dejarían guardar ni borrar.
    if (!estado.user) return mostrarToast('Aún no hay sesión. Recarga la página.', 'warning');
    estado.titulo = titulo;

    if (!estado.cola.length) {   // primera vez: armamos la cola con lo que hay en el formulario
        let origenes;
        if (estado.tipoSubida === 'link') {
            const link = urlSegura($('video-link').value.trim());
            if (!link) return mostrarToast('Pega un link https válido', 'warning');
            origenes = [{ link }];
        } else {
            const files = [...estado.seleccion]; // la selección propia (no el <input>): así puede incluir imágenes ya editadas
            if (!files.length) return mostrarToast('Selecciona al menos un archivo', 'warning');
            const grande = files.find((f) => !f.type.startsWith('image/') && f.size > 200 * 1024 * 1024);
            if (grande) return mostrarToast(tx('"{nombre}" pesa más de 200MB', { nombre: grande.name }), 'warning');
            const pesado = estado.destino && files.find((f) => !f.type.startsWith('image/') && f.size > LIMITE_PRIVADO);
            if (pesado) return mostrarToast(tx('"{nombre}" pesa más de 19MB (el máximo en álbumes privados)', { nombre: pesado.name }), 'warning');
            origenes = files.map((file) => ({ file }));
        }
        estado.cola = origenes.map((o, i) => crearJob({ ...o, destino: estado.destino, album: estado.destino ? null : (estado.albumSubida?.id ?? null) }, i)); // cada trabajo recuerda su destino, aunque luego cambies de pantalla
        estado.cola.forEach(pintarFila);
        $('previas').hidden = true; // ya están en la cola: no mostrarlos dos veces
    } else {                     // ya había cola: el botón funciona como "Reintentar fallidos"
        estado.cola.filter((j) => j.estado === 'error').forEach((j) => { j.estado = 'espera'; j.msg = ''; j.progreso = 0; pintarFila(j); });
    }
    await procesarCola();
});

function resetForm() {
    $('form-subida').reset();
    estado.seleccion = []; renderPrevias();
    limpiarCola();
    cambiarTab('archivo');
}

// ---------- Tabs, modal y drag & drop ----------
function cambiarTab(tipo) {
    estado.tipoSubida = tipo;
    if (!estado.subiendo) limpiarCola(); // otra pestaña = otra tanda: la cola anterior ya no aplica
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tipo === tipo));
    $('seccion-archivo').style.display = tipo === 'archivo' ? 'block' : 'none';
    $('seccion-link').style.display = tipo === 'link' ? 'block' : 'none';
    $('video-link').required = tipo === 'link';
}
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => cambiarTab(b.dataset.tipo)));

$('btn-abrir-modal').addEventListener('click', () => abrirSubida(null, albumPubParaSubir())); // dentro de un álbum tuyo, sube a ese álbum
$('btn-cerrar-modal').addEventListener('click', () => $('modal-subida').classList.remove('active'));
$('modal-subida').addEventListener('click', (e) => { if (e.target === $('modal-subida')) $('modal-subida').classList.remove('active'); });

const zona = $('drop-zone');
['dragenter', 'dragover'].forEach((ev) => zona.addEventListener(ev, (e) => { e.preventDefault(); zona.classList.add('dragover'); }));
['dragleave', 'drop'].forEach((ev) => zona.addEventListener(ev, () => zona.classList.remove('dragover')));
// Aviso INMEDIATO de archivos demasiado pesados (antes de las vistas previas y de intentar cifrar nada). Las imágenes no cuentan: se recomprimen antes de subir.
// La misma comprobación se repite al pulsar Publicar, por si el archivo llegó por otro camino.
function filtrarPorPeso(files) {
    const MAX_VIDEO = 200 * 1024 * 1024;
    const pesa = (f) => !f.type.startsWith('image/') && (f.size > MAX_VIDEO || (!!estado.destino && f.size > LIMITE_PRIVADO));
    files.filter(pesa).slice(0, 3).forEach((f) => mostrarToast(tx(estado.destino && f.size <= MAX_VIDEO ? '"{nombre}" pesa más de 19MB (el máximo en álbumes privados)' : '"{nombre}" pesa más de 200MB', { nombre: f.name }), 'warning'));
    return files.filter((f) => !pesa(f));
}
$('video-archivo').addEventListener('change', (e) => {
    if (!estado.subiendo) limpiarCola(); // elegiste otros archivos: la cola anterior ya no aplica
    estado.seleccion = filtrarPorPeso([...e.target.files]); // un FileList no se puede modificar; esta copia sí (para quitar o reemplazar por la versión editada)
    renderPrevias();
});

// Vista previa de lo elegido, ANTES de publicar: miniatura, nombre, y botones para editar (solo imágenes) o quitar.
function renderPrevias() {
    $('previas').querySelectorAll('img').forEach((i) => URL.revokeObjectURL(i.src)); // libera la memoria de las miniaturas anteriores
    const mb = estado.seleccion.reduce((t, f) => t + f.size, 0) / 1048576;
    $('file-name').textContent = estado.seleccion.length > 1 ? tx('{n} archivos ({mb}MB)', { n: estado.seleccion.length, mb: mb.toFixed(2) }) : estado.seleccion[0] ? `${estado.seleccion[0].name} (${mb.toFixed(2)}MB)` : '';
    $('previas').replaceChildren(...estado.seleccion.map((f, i) => {
        const esImg = f.type.startsWith('image/');
        return el('div', { class: 'previa' },
            esImg ? el('img', { src: URL.createObjectURL(f), alt: '' }) : el('span', { class: 'previa-video' }, icono('fas fa-film')),
            el('span', { class: 'previa-nombre', text: f.name }),
            esImg && f.type !== 'image/gif' ? btnCola('Editar imagen', icono('fas fa-crop-simple'), () => abrirEditor(i)) : null, // un GIF editado perdería la animación
            btnCola('Quitar', icono('fas fa-xmark'), () => { estado.seleccion.splice(i, 1); renderPrevias(); }));
    }));
}

// ---------- Filtros y búsqueda ----------
// Pinta el botón activo y avisa a los lectores de pantalla con aria-pressed.
function marcarFiltro() {
    document.querySelectorAll('.filtro').forEach((x) => {
        const on = x.dataset.filtro === estado.filtro;
        x.classList.toggle('active', on); x.setAttribute('aria-pressed', String(on));
    });
}
document.querySelectorAll('.filtro').forEach((b) => b.addEventListener('click', () => {
    estado.filtro = b.dataset.filtro; estado.pagina = 1;
    marcarFiltro(); mostrarPagina();
}));
marcarFiltro();
let temporizador;
$('buscador').addEventListener('input', (e) => { // debounce: espera a que dejes de teclear
    clearTimeout(temporizador);
    temporizador = setTimeout(() => { estado.busqueda = e.target.value.trim(); estado.pagina = 1; mostrarPagina(); }, 200);
});

// ---------- Pegar (Ctrl+V) o arrastrar archivos a CUALQUIER parte de la página ----------
// Abre el modal de subida con los archivos ya puestos; solo falta escribir el título.
function recibirArchivos(lista) {
    const files = [...lista].filter((f) => /^(image|video)\//.test(f.type));
    if (!files.length) return false;
    // Dentro de los álbumes privados, soltar o pegar archivos los manda al álbum abierto (o avisa si no hay uno desbloqueado).
    const destino = estado.vista === 'privado' ? destinoActual() : null;
    if (estado.vista === 'privado' && !destino) { mostrarToast('Abre un álbum tuyo para subir archivos', 'warning'); return true; }
    const album = destino ? null : albumPubParaSubir();
    if (estado.vista === 'albumes' && albumActivoId && !album) { mostrarToast('Solo quien creó el álbum puede añadir fotos y videos.', 'warning'); return true; }
    cambiarTab('archivo');
    abrirSubida(destino, album); // ANTES de soltar los archivos en el formulario: así la comprobación de peso ya sabe si el destino es un álbum privado
    const dt = new DataTransfer(); // un <input type="file"> solo acepta archivos a través de un DataTransfer
    files.forEach((f) => dt.items.add(f));
    $('video-archivo').files = dt.files;
    $('video-archivo').dispatchEvent(new Event('change')); // para que se actualice el texto "N archivos"
    $('video-titulo').focus();
    return true;
}
document.addEventListener('paste', (e) => {
    if (/^(input|textarea)$/i.test(e.target.tagName)) return; // pegando texto en un campo: no interferir
    if (recibirArchivos(e.clipboardData?.files || [])) e.preventDefault();
});
const traeArchivos = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
let arrastres = 0; // dragenter/dragleave se disparan por cada elemento hijo: contamos entradas y salidas
window.addEventListener('dragenter', (e) => { if (traeArchivos(e)) { arrastres++; document.body.classList.add('arrastrando'); } });
window.addEventListener('dragleave', (e) => { if (traeArchivos(e) && --arrastres <= 0) { arrastres = 0; document.body.classList.remove('arrastrando'); } });
window.addEventListener('dragover', (e) => { if (traeArchivos(e)) e.preventDefault(); }); // sin esto el navegador no permite soltar
window.addEventListener('drop', (e) => {
    arrastres = 0; document.body.classList.remove('arrastrando');
    if (traeArchivos(e)) { e.preventDefault(); recibirArchivos(e.dataTransfer.files); }
});

// ---------- Tema claro / oscuro ----------
// El tema inicial lo pone un mini script en el <head> (antes de pintar) para que no haya un destello del otro tema.
function aplicarTema(tema, guardar = true) {
    document.documentElement.dataset.tema = tema;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tema === 'claro' ? '#F4F1E8' : '#121212'); // color de la barra del celular
    if (guardar) ls.set('pf_tema', tema);
    const b = $('btn-tema');
    if (b) { b.title = tx(tema === 'claro' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro'); b.setAttribute('aria-label', b.title); }
}
$('btn-tema').addEventListener('click', () => aplicarTema(document.documentElement.dataset.tema === 'claro' ? 'oscuro' : 'claro'));
aplicarTema(document.documentElement.dataset.tema || 'oscuro', false);

// ---------- Mini tutorial (solo la primera visita) y ayuda de atajos ----------
const abrirTutorial = () => { $('tutorial-modal').classList.add('active'); $('tutorial-ok').focus(); };
function cerrarTutorial() { $('tutorial-modal').classList.remove('active'); ls.set('pf_tutorial', '1'); } // "visto": no vuelve a salir solo
$('tutorial-ok').addEventListener('click', cerrarTutorial);
$('btn-tutorial').addEventListener('click', abrirTutorial);
$('btn-atajos').addEventListener('click', () => $('atajos-modal').classList.add('active'));
$('atajos-ok').addEventListener('click', () => $('atajos-modal').classList.remove('active'));
$('tutorial-modal').addEventListener('click', (e) => { if (e.target === $('tutorial-modal')) cerrarTutorial(); });
$('atajos-modal').addEventListener('click', (e) => { if (e.target === $('atajos-modal')) $('atajos-modal').classList.remove('active'); });
if (!ls.get('pf_tutorial')) setTimeout(abrirTutorial, 700); // un respiro para que cargue la galería antes

// ---------- Orden de la galería (se recuerda entre visitas) ----------
const ordenGuardado = ls.get('pf_orden');
if (['foto', 'queridas'].includes(ordenGuardado)) { estado.orden = ordenGuardado; $('orden').value = ordenGuardado; }
$('orden').addEventListener('change', (e) => { estado.orden = e.target.value; ls.set('pf_orden', estado.orden); estado.pagina = 1; mostrarPagina(); });

// ---------- Editor de imágenes: girar, voltear y recortar antes de publicar ----------
const ed = { bmp: null, file: null, indice: 0, rot: 0, flip: false, aspecto: null, zoom: 1, px: 0, py: 0 };
const CAJA = { ancho: 480, alto: 360 }; // el marco de la vista previa siempre cabe en esta caja
function pintarEditor() {
    const c = $('editor-canvas');
    const g = geometria(ed.bmp, ed, 1, 1), A = ed.aspecto || g.rw / g.rh;     // g.rw/g.rh: proporción de la imagen girada
    const [W, H] = A >= CAJA.ancho / CAJA.alto ? [CAJA.ancho, CAJA.ancho / A] : [CAJA.alto * A, CAJA.alto];
    c.width = Math.round(W); c.height = Math.round(H);
    renderizar(c.getContext('2d'), ed.bmp, ed, c.width, c.height);
}
async function abrirEditor(indice) {
    const file = estado.seleccion[indice];
    try { ed.bmp = await createImageBitmap(file); } catch { return mostrarToast('No se pudo abrir esta imagen para editarla', 'error'); }
    Object.assign(ed, { file, indice, rot: 0, flip: false, aspecto: null, zoom: 1, px: 0, py: 0 });
    $('ed-zoom').value = 1;
    document.querySelectorAll('.chip-ed').forEach((b) => b.classList.toggle('active', b.dataset.aspecto === '0'));
    $('editor-modal').classList.add('active'); pintarEditor(); $('ed-aplicar').focus();
}
function cerrarEditor() { $('editor-modal').classList.remove('active'); ed.bmp?.close?.(); ed.bmp = null; }
const cambiarEd = (cambios) => { Object.assign(ed, cambios); pintarEditor(); };
$('ed-izq').addEventListener('click', () => cambiarEd({ rot: (ed.rot + 3) % 4, px: 0, py: 0 }));
$('ed-der').addEventListener('click', () => cambiarEd({ rot: (ed.rot + 1) % 4, px: 0, py: 0 }));
$('ed-voltear').addEventListener('click', () => cambiarEd({ flip: !ed.flip }));
$('ed-zoom').addEventListener('input', (e) => cambiarEd({ zoom: Number(e.target.value) }));
document.querySelectorAll('.chip-ed').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.chip-ed').forEach((x) => x.classList.toggle('active', x === b));
    cambiarEd({ aspecto: Number(b.dataset.aspecto) || null, px: 0, py: 0 }); // "0" = proporción original
}));
// Arrastrar la imagen dentro del marco para elegir qué parte se queda.
let arrastre = null;
$('editor-canvas').addEventListener('pointerdown', (e) => { arrastre = { x: e.clientX, y: e.clientY }; e.target.setPointerCapture?.(e.pointerId); });
$('editor-canvas').addEventListener('pointermove', (e) => {
    if (!arrastre) return;
    const r = e.target.getBoundingClientRect(), g = geometria(ed.bmp, ed, e.target.width, e.target.height);
    ed.px = acotar(ed.px + (e.clientX - arrastre.x) / r.width, -g.mx / e.target.width, g.mx / e.target.width); // se guarda como fracción del marco
    ed.py = acotar(ed.py + (e.clientY - arrastre.y) / r.height, -g.my / e.target.height, g.my / e.target.height);
    arrastre = { x: e.clientX, y: e.clientY };
    pintarEditor();
});
['pointerup', 'pointercancel'].forEach((t) => $('editor-canvas').addEventListener(t, () => { arrastre = null; }));
$('ed-cancelar').addEventListener('click', cerrarEditor);
$('ed-aplicar').addEventListener('click', async () => {
    const [W, H] = medidasExport(ed.bmp, ed);
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    renderizar(c.getContext('2d'), ed.bmp, ed, W, H); // mismo dibujo que la vista previa, pero al tamaño real
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    if (!blob) return mostrarToast('No se pudo aplicar la edición', 'error');
    const nuevo = new File([blob], `${ed.file.name.replace(/\.[^.]+$/, '')}-editada.jpg`, { type: 'image/jpeg', lastModified: ed.file.lastModified });
    nuevo.__tomada = await fechaDeToma(ed.file); // al exportar de nuevo se pierde el EXIF: guardamos la fecha de toma antes
    estado.seleccion[ed.indice] = nuevo; renderPrevias(); cerrarEditor();
    mostrarToast('Edición aplicada', 'success');
});

// =====================================================================
// ÁLBUMES PRIVADOS (el esquema de cifrado está explicado en cripto.js)
// Regla de oro: la llave maestra solo vive en MEMORIA (estado.privado.mk). Nunca va a localStorage ni a Firestore.
// =====================================================================
const ALBUMES_PRIVADOS = true;            // interruptor: en false se oculta toda la sección
const LIMITE_PRIVADO = 19 * 1024 * 1024;  // un bot de Telegram solo descarga hasta 20 MB; el cifrado añade 16 bytes
const AUTOBLOQUEO_MS = 5 * 60 * 1000;     // sin actividad: el álbum se bloquea solo
const OCULTO_MS = 2 * 60 * 1000;          // con la pestaña en segundo plano se bloquea antes

// Este dispositivo recuerda SOLO el código, el nombre y el método de cada álbum: nada que lo abra por sí solo.
const leerAlbumes = () => { try { return JSON.parse(ls.get('pf_albumes') || '[]'); } catch { return []; } };
const guardarAlbumes = (l) => ls.set('pf_albumes', JSON.stringify(l));
const recordarAlbum = (a) => guardarAlbumes([a, ...leerAlbumes().filter((x) => x.id !== a.id)]);

if (!ALBUMES_PRIVADOS) document.querySelector('.vistas').hidden = true;
function cambiarVista(v, conservarAlbum = false) {
    if (v !== 'privado') bloquearAlbum(); // salir de la sección privada bloquea el álbum abierto
    if (!conservarAlbum) { albumActivoId = null; if (/^#a\//.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); } // al cambiar de pestaña se sale del álbum
    estado.vista = v;
    const enAlbum = v === 'albumes' && !!albumActivoId; // "Álbumes públicos" muestra la lista; con un álbum abierto muestra la galería filtrada
    $('vista-publica').hidden = !(v === 'publico' || enAlbum); $('vista-albumes').hidden = !(v === 'albumes' && !enAlbum);
    $('vista-privada').hidden = v !== 'privado'; $('vista-novedades').hidden = v !== 'novedades'; $('vista-reportes').hidden = v !== 'reportes';
    document.querySelectorAll('.vista').forEach((b) => { const on = b.dataset.vista === v; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    if (v === 'privado') pintarAlbumes();
    if (v === 'novedades') marcarNovedadesVistas();
    if (v === 'reportes') pintarReportes();
    // Solo cuando se entra o se sale de un álbum la galería empieza limpia (sin la búsqueda ni el filtro del contexto anterior).
    const ctx = enAlbum ? albumActivoId : '';
    if (ctx !== ctxAlbumActual) { ctxAlbumActual = ctx; estado.busqueda = ''; $('buscador').value = ''; estado.filtro = 'todo'; marcarFiltro(); estado.pagina = 1; escucharItemsAlbum(ctx || null); }
    actualizarCargarMas(); mostrarPagina(); pintarAlbumesPub(); actualizarBannerAlbum();
}
document.querySelectorAll('.vista').forEach((b) => b.addEventListener('click', () => cambiarVista(b.dataset.vista)));

// Abre el modal de subida en uno de dos modos: público (por defecto) o hacia un álbum privado (destino = { id, mk, nombre }).
function abrirSubida(destino = null, album = null) {
    estado.destino = destino; estado.albumSubida = destino ? null : album; // album = { id, titulo } de un álbum PÚBLICO (nunca junto con uno privado)
    const priv = !!destino;
    $('subida-titulo').textContent = tituloSubida();
    $('priv-aviso-subida').hidden = !priv;
    $('video-titulo').closest('.field').hidden = priv; // en privado el título es el nombre del archivo, y se guarda cifrado
    $('video-titulo').required = !priv;
    document.querySelector('#modal-subida .tabs').hidden = priv; // un link externo no se puede cifrar
    if (priv) cambiarTab('archivo');
    actualizarBoton();
    $('modal-subida').classList.add('active');
}
const destinoActual = () => estado.privado?.propio ? { id: estado.privado.id, mk: estado.privado.mk, nombre: estado.privado.nombre } : null;

// ---------- Lista de álbumes de este dispositivo ----------
function pintarAlbumes() {
    const lista = leerAlbumes();
    $('priv-lista').replaceChildren(...(lista.length ? lista.map((a) => el('article', { class: 'album-card' },
        el('div', { class: 'album-icono' }, icono('fas fa-lock')),
        el('div', { class: 'album-datos' }, el('strong', { text: a.nombre || tx('Álbum privado') }),
            el('span', { class: 'album-meta', text: `${a.metodo === 'pin' ? 'PIN' : tx('Frase secreta')} · ${agrupar(a.id).slice(0, 9)}…` })),
        el('div', { class: 'album-botones' },
            btnCola('Quitar de este dispositivo', icono('fas fa-xmark'), () => quitarAlbumLocal(a)),
            el('button', { type: 'button', class: 'btn-ok', text: tx('Abrir'), onclick: () => pedirDesbloqueo(a) }))))
        : [el('p', { class: 'priv-vacio-lista', text: tx('Aún no tienes álbumes en este dispositivo. Crea uno, o ábrelo con su código.') })]));
}
async function quitarAlbumLocal(a) {
    if (!(await confirmar('Quitar álbum', 'Solo se quita de este dispositivo. Tus archivos siguen guardados: podrás volver a abrirlo con su código y tu secreto.', 'Quitar'))) return;
    guardarAlbumes(leerAlbumes().filter((x) => x.id !== a.id)); pintarAlbumes();
}

// ---------- Crear un álbum ----------
const metodoElegido = () => document.querySelector('input[name="metodo"]:checked').value;
const etiquetaMetodo = () => { $('album-secreto-etq').textContent = tx(metodoElegido() === 'pin' ? 'PIN (8 a 12 dígitos)' : 'Frase secreta (mínimo 10 caracteres)'); };
function ajustarMetodo() {
    const pin = metodoElegido() === 'pin';
    etiquetaMetodo();
    for (const id of ['album-secreto', 'album-secreto2']) { $(id).inputMode = pin ? 'numeric' : 'text'; $(id).value = ''; }
}
document.querySelectorAll('input[name="metodo"]').forEach((r) => r.addEventListener('change', ajustarMetodo));
$('btn-crear-album').addEventListener('click', () => { $('form-album').reset(); ajustarMetodo(); $('album-error').hidden = true; $('album-modal').classList.add('active'); $('album-nombre').focus(); });
$('album-cerrar').addEventListener('click', () => $('album-modal').classList.remove('active'));
$('form-album').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = (m) => { $('album-error').textContent = tx(m); $('album-error').dataset.clave = m; $('album-error').hidden = false; };
    if (!estado.user) return err('Aún no hay sesión. Recarga la página.');
    const nombre = $('album-nombre').value.trim(), metodo = metodoElegido(), s1 = $('album-secreto').value, s2 = $('album-secreto2').value;
    if (!nombre) return err('Ponle un nombre al álbum');
    const malo = validarSecreto(s1, metodo); if (malo) return err(malo);
    if (s1 !== s2) return err('Los dos secretos no coinciden');
    $('album-error').hidden = true; $('album-crear').disabled = true; $('album-crear').textContent = tx('Creando…'); // derivar la llave tarda ~1 s a propósito
    try {
        const { id, recup, doc: d, mk } = await crearAlbumCripto(nombre, s1, metodo);
        const batch = writeBatch(db);
        batch.set(doc(db, 'albumes', id), { uid: estado.user.uid, creado: serverTimestamp(), ...d });
        batch.set(doc(db, 'limites', estado.user.uid), { ultima: serverTimestamp() });
        await batch.commit();
        recordarAlbum({ id, nombre, metodo });
        $('album-modal').classList.remove('active'); $('form-album').reset();
        mostrarCodigos(id, recup, () => entrarAlbum({ id, nombre, metodo }, mk, { ...d, uid: estado.user.uid }));
    } catch (e2) { console.error(e2); err(tx('No se pudo crear el álbum') + cod(e2)); }
    finally { $('album-crear').disabled = false; $('album-crear').textContent = tx('Crear álbum'); }
});
// El código y la clave de recuperación se muestran UNA vez; al continuar se borran de la pantalla.
function mostrarCodigos(id, recup, alContinuar) {
    $('guardar-id').textContent = agrupar(id); $('guardar-recup').textContent = agrupar(recup);
    $('guardar-ok').checked = false; $('guardar-continuar').disabled = true;
    $('guardar-modal').classList.add('active');
    $('guardar-continuar').onclick = () => { $('guardar-modal').classList.remove('active'); $('guardar-id').textContent = ''; $('guardar-recup').textContent = ''; alContinuar(); };
}
$('guardar-ok').addEventListener('change', (e) => { $('guardar-continuar').disabled = !e.target.checked; });
document.querySelectorAll('[data-copiar]').forEach((b) => b.addEventListener('click', async () => {
    const texto = $(b.dataset.copiar).textContent;
    try { await navigator.clipboard.writeText(texto); mostrarToast('Copiado', 'success'); } catch { window.prompt(tx('Copia este texto:'), texto); }
}));

// ---------- Abrir con un código (otro dispositivo, o si borraste los datos del navegador) ----------
$('btn-abrir-codigo').addEventListener('click', () => { $('codigo-input').value = ''; $('codigo-error').hidden = true; $('codigo-modal').classList.add('active'); $('codigo-input').focus(); });
$('codigo-cancelar').addEventListener('click', () => $('codigo-modal').classList.remove('active'));
$('form-codigo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = (m) => { $('codigo-error').textContent = tx(m); $('codigo-error').dataset.clave = m; $('codigo-error').hidden = false; };
    const id = normalizarCodigo($('codigo-input').value);
    if (!CODIGO_VALIDO.test(id)) return err('Ese código no parece válido (son 26 letras y números)');
    try {
        const snap = await getDoc(doc(db, 'albumes', id));
        if (!snap.exists()) return err('No existe ningún álbum con ese código');
        const album = leerAlbumes().find((a) => a.id === id) || { id, nombre: null, metodo: snap.data().metodo };
        recordarAlbum(album); pintarAlbumes();
        $('codigo-modal').classList.remove('active'); pedirDesbloqueo(album);
    } catch (e2) { console.error(e2); err(tx('No se pudo comprobar el código') + cod(e2)); }
});

// ---------- Desbloquear ----------
let albumPorAbrir = null, usandoRecup = false;
const intentos = new Map(); // intentos fallidos por álbum (en memoria): pausa creciente. Es un freno para quien mira por encima del hombro; la defensa real es el cálculo lento (PBKDF2)
function configurarDesbloqueo() {
    const a = albumPorAbrir, pin = a.metodo === 'pin' && !usandoRecup, inp = $('desbloqueo-input');
    $('desbloqueo-titulo').textContent = tx('Desbloquear «{nombre}»', { nombre: a.nombre || tx('álbum privado') });
    inp.value = ''; inp.inputMode = pin ? 'numeric' : 'text';
    inp.placeholder = tx(usandoRecup ? 'Clave de recuperación' : pin ? 'PIN' : 'Frase secreta');
    $('desbloqueo-recup').textContent = tx(usandoRecup ? (a.metodo === 'pin' ? 'Usar mi PIN' : 'Usar mi frase') : 'Usé una clave de recuperación');
    $('desbloqueo-error').hidden = true;
}
function pedirDesbloqueo(album) {
    albumPorAbrir = album; usandoRecup = false; configurarDesbloqueo();
    $('desbloqueo-modal').classList.add('active'); $('desbloqueo-input').focus();
}
const errorDesbloqueo = (m) => { $('desbloqueo-error').textContent = tx(m); $('desbloqueo-error').dataset.clave = m; $('desbloqueo-error').hidden = false; };
$('desbloqueo-recup').addEventListener('click', () => { usandoRecup = !usandoRecup; configurarDesbloqueo(); $('desbloqueo-input').focus(); });
$('desbloqueo-cancelar').addEventListener('click', () => $('desbloqueo-modal').classList.remove('active'));
$('form-desbloqueo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = albumPorAbrir, secreto = $('desbloqueo-input').value;
    const espera = (intentos.get(a.id)?.hasta || 0) - Date.now();
    if (espera > 0) return errorDesbloqueo(tx('Espera {s} s antes de volver a intentar', { s: Math.ceil(espera / 1000) }));
    if (!secreto) return;
    $('desbloqueo-ok').disabled = true; $('desbloqueo-ok').textContent = tx('Desbloqueando…');
    try {
        const snap = await getDoc(doc(db, 'albumes', a.id));
        if (!snap.exists()) { $('desbloqueo-modal').classList.remove('active'); return mostrarToast('Este álbum ya no existe', 'error'); }
        const d = snap.data();
        const mk = await abrirAlbumCripto(a.id, d, secreto, usandoRecup);
        intentos.delete(a.id); $('desbloqueo-modal').classList.remove('active');
        await entrarAlbum(a, mk, d);
    } catch (err) {
        if (err.message === 'SECRETO_INCORRECTO') {
            const n = (intentos.get(a.id)?.n || 0) + 1;
            intentos.set(a.id, { n, hasta: Date.now() + (n >= 3 ? Math.min(30, 2 ** (n - 2)) * 1000 : 0) }); // desde el 3.er fallo: 2 s, 4 s, 8 s... hasta 30 s
            errorDesbloqueo(usandoRecup ? 'Clave de recuperación incorrecta' : 'Frase o PIN incorrectos');
        } else if (['DOC_INVALIDO', 'PARAMETROS_INVALIDOS'].includes(err.message)) { console.error(err); errorDesbloqueo('El álbum parece dañado o no es compatible'); }
        else { console.error(err); errorDesbloqueo(tx('No se pudo abrir el álbum') + cod(err)); }
    } finally { $('desbloqueo-ok').disabled = false; $('desbloqueo-ok').textContent = tx('Desbloquear'); }
});

// ---------- Dentro del álbum ----------
async function entrarAlbum(album, mk, d) {
    let nombre = album.nombre;
    try { nombre = (await descifrarJSON(mk, d.nombre, `${album.id}:nombre`)).nombre; } catch { /* sin nombre: se usa el recordado */ }
    recordarAlbum({ id: album.id, nombre, metodo: d.metodo });
    const p = estado.privado = { id: album.id, nombre, mk, propio: d.uid === estado.user?.uid, items: [], idsTodos: [], urls: new Map(), ultimoUso: Date.now(), unsub: null };
    $('priv-nombre').textContent = nombre;
    $('priv-lista-wrap').hidden = true; $('priv-album').hidden = false;
    for (const id of ['priv-subir', 'priv-eliminar']) $(id).hidden = !p.propio;  // solo el dispositivo que lo creó puede subir o borrar (lo exigen las reglas)
    $('priv-lectura').hidden = p.propio;
    p.unsub = onSnapshot(query(collection(db, 'albumes', album.id, 'items'), orderBy('fecha', 'desc')), async (snap) => {
        const docs = snap.docs.map((x) => ({ id: x.id, ...x.data() }));
        const items = (await Promise.all(docs.map(async (it) => {
            try { return { ...it, meta: await descifrarJSON(mk, it.meta, `${album.id}:meta`) }; } catch { return null; } // un elemento alterado o dañado simplemente no se muestra
        }))).filter(Boolean);
        if (estado.privado !== p) return; // se bloqueó mientras descifrábamos
        p.items = items; p.idsTodos = docs.map((x) => x.id);
        pintarGridPrivado();
    }, (err) => { console.error(err); mostrarToast(tx('No se pudo cargar el álbum') + cod(err), 'error'); });
}
function bloquearAlbum(aviso) {
    const p = estado.privado; if (!p) return;
    p.unsub?.();
    p.urls.forEach((pr) => pr.then((u) => URL.revokeObjectURL(u)).catch(() => {})); // libera los archivos descifrados de la memoria
    estado.privado = null;
    estado.cola.filter((j) => j.destino && !['ok', 'cancelado'].includes(j.estado)).forEach(cancelarJob); // nada privado sigue subiendo con el álbum cerrado
    if (estado.destino) { estado.destino = null; $('modal-subida').classList.remove('active'); }
    cerrarVisor(); $('priv-grid').replaceChildren(); $('priv-album').hidden = true; $('priv-lista-wrap').hidden = false;
    pintarAlbumes();
    if (aviso) mostrarToast(aviso, 'info');
}
$('priv-bloquear').addEventListener('click', () => bloquearAlbum());
$('priv-subir').addEventListener('click', () => { const d = destinoActual(); if (d) abrirSubida(d); });
$('priv-codigo').addEventListener('click', async () => {
    const t = agrupar(estado.privado.id);
    try { await navigator.clipboard.writeText(t); mostrarToast('Código del álbum copiado', 'success'); } catch { window.prompt(tx('Código del álbum:'), t); }
});
// Bloqueo automático: por inactividad, por estar en segundo plano y al cerrar la pestaña.
['click', 'keydown', 'pointerdown', 'touchstart'].forEach((t) => document.addEventListener(t, () => { if (estado.privado) estado.privado.ultimoUso = Date.now(); }, { passive: true }));
setInterval(() => { if (estado.privado && Date.now() - estado.privado.ultimoUso > AUTOBLOQUEO_MS) bloquearAlbum('Álbum bloqueado por inactividad'); }, 10000);
let timerOculto = null;
document.addEventListener('visibilitychange', () => { clearTimeout(timerOculto); if (document.visibilityState === 'hidden' && estado.privado) timerOculto = setTimeout(() => bloquearAlbum('Álbum bloqueado'), OCULTO_MS); });
addEventListener('pagehide', () => bloquearAlbum());

// ---------- Archivos cifrados: bajar, descifrar y mostrar ----------
async function bajarDescifrado(item, campo) { // campo: 'archivo' | 'mini'
    const p = estado.privado; if (!p) throw new Error('Álbum bloqueado');
    const mini = campo === 'mini';
    const r = await fetch(`${WORKER_BASE}/file/${encodeURIComponent(mini ? item.m : item.f)}`);
    if (!r.ok) throw new Error('No se pudo descargar el archivo');
    const claro = await descifrarBytes(p.mk, deB64(mini ? item.ivm : item.iv), await r.arrayBuffer(), `${p.id}:${campo}`); // lanza si el archivo fue alterado
    return new Blob([claro], { type: mini ? 'image/jpeg' : (item.meta.mime || 'application/octet-stream') });
}
function urlDe(item, campo) { // guarda en caché la promesa: un archivo se baja y descifra una sola vez
    const p = estado.privado, k = `${item.id}:${campo}`;
    if (!p.urls.has(k)) p.urls.set(k, bajarDescifrado(item, campo).then((b) => { if (estado.privado !== p) throw new Error('Álbum bloqueado'); return URL.createObjectURL(b); }));
    return p.urls.get(k);
}
// Las miniaturas se bajan solo cuando la tarjeta está a punto de verse.
const obsMini = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) { obsMini.unobserve(en.target); en.target.__cargar?.(); } }), { rootMargin: '200px' });
function crearTarjetaPrivada(item, i) {
    const ph = el('div', { class: 'priv-ph' }, icono(item.meta.tipo === 'video' ? 'fas fa-film' : 'far fa-image'));
    const media = el('div', { class: 'card-media', role: 'button', tabindex: '0', 'aria-label': tx('Abrir «{titulo}»', { titulo: item.meta.titulo }), onclick: () => abrirVisor(i),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirVisor(i); } } },
        el('div', { class: 'card-badges' }, el('span', { class: 'card-badge', text: tx(item.meta.tipo === 'video' ? 'Video' : 'Imagen') })), ph);
    media.__cargar = async () => {
        if (!item.m) return;
        try { ph.replaceWith(el('img', { src: await urlDe(item, 'mini'), alt: '' })); } catch { /* se queda el ícono */ }
    };
    obsMini.observe(media);
    const acciones = el('div', { class: 'card-actions' }, btnAccion('download', 'Descargar', 'fas fa-download', () => descargarPrivado(item)));
    if (estado.privado.propio) acciones.append(btnAccion('delete', 'Eliminar', 'fas fa-trash', () => eliminarItemPrivado(item)));
    return el('article', { class: 'card', 'data-id': item.id, 'aria-label': item.meta.titulo }, media, acciones,
        el('div', { class: 'card-title' }, el('span', { class: 'card-title-text', text: item.meta.titulo }),
            item.meta.tomada ? el('time', { class: 'card-fecha', datetime: new Date(item.meta.tomada).toISOString(), text: fmtFecha(item.meta.tomada) }) : null));
}
function pintarGridPrivado() {
    const p = estado.privado; if (!p) return;
    $('priv-grid').replaceChildren(...p.items.map(crearTarjetaPrivada));
    $('priv-vacio').hidden = p.items.length > 0;
}
async function descargarPrivado(item) {
    try {
        const a = el('a', { href: await urlDe(item, 'archivo'), download: `${nombreSeguro(item.meta.titulo)}.${extensionDe(item.meta.mime, '', item.meta.tipo)}` }); // extensión según lo que realmente se guardó
        document.body.append(a); a.click(); a.remove();
    } catch (e) { console.error(e); mostrarToast('No se pudo descifrar el archivo', 'error'); }
}
async function eliminarItemPrivado(item) {
    if (!(await confirmar('Eliminar archivo', tx('«{titulo}» se borrará del álbum.', { titulo: item.meta.titulo })))) return;
    try { await deleteDoc(doc(db, 'albumes', estado.privado.id, 'items', item.id)); mostrarToast('Archivo eliminado', 'success'); }
    catch (e) { console.error(e); mostrarToast(tx('No tienes permiso para eliminar esto') + cod(e), 'error'); }
}
$('priv-eliminar').addEventListener('click', async () => {
    const p = estado.privado;
    if (!(await confirmar('Eliminar álbum', tx('Se borrarán «{nombre}» y todo lo que contiene. No se puede deshacer.', { nombre: p.nombre })))) return;
    try {
        for (let i = 0; i < p.idsTodos.length; i += 400) { // un batch admite hasta 500 operaciones
            const b = writeBatch(db); p.idsTodos.slice(i, i + 400).forEach((x) => b.delete(doc(db, 'albumes', p.id, 'items', x))); await b.commit();
        }
        await deleteDoc(doc(db, 'albumes', p.id)); // primero los archivos: las reglas del álbum dependen de que este documento exista
        guardarAlbumes(leerAlbumes().filter((a) => a.id !== p.id));
        bloquearAlbum(); mostrarToast('Álbum eliminado', 'success');
    } catch (e) { console.error(e); mostrarToast(tx('No se pudo eliminar el álbum') + cod(e), 'error'); }
});

// ---------- Visor ----------
let visorIdx = 0;
async function abrirVisor(i) {
    const p = estado.privado, item = p?.items[i]; if (!item) return;
    visorIdx = i;
    $('visor-priv').classList.add('active');
    $('visor-titulo').textContent = item.meta.titulo;
    $('visor-contador').textContent = `${i + 1} / ${p.items.length}${item.meta.tomada ? ` · ${fmtFecha(item.meta.tomada)}` : ''}`;
    $('visor-medio').replaceChildren(el('p', { class: 'visor-cargando', text: tx('Descifrando…') }));
    try {
        const url = await urlDe(item, 'archivo');
        if (visorIdx !== i || !estado.privado) return; // cambiaste de archivo mientras se descifraba
        $('visor-medio').replaceChildren(item.meta.tipo === 'video' ? el('video', { src: url, controls: '', autoplay: '', playsinline: '' }) : el('img', { src: url, alt: item.meta.titulo }));
    } catch (e) { console.error(e); if (visorIdx === i) $('visor-medio').replaceChildren(el('p', { class: 'visor-cargando', text: tx('No se pudo descifrar este archivo') })); }
}
function cerrarVisor() { $('visor-priv').classList.remove('active'); $('visor-medio').replaceChildren(); }
const moverVisor = (d) => { const n = estado.privado?.items.length; if (n) abrirVisor((visorIdx + d + n) % n); };
$('visor-cerrar').addEventListener('click', cerrarVisor);
$('visor-prev').addEventListener('click', () => moverVisor(-1));
$('visor-next').addEventListener('click', () => moverVisor(1));
document.addEventListener('keydown', (e) => { if ($('visor-priv').classList.contains('active')) { if (e.key === 'ArrowRight') moverVisor(1); if (e.key === 'ArrowLeft') moverVisor(-1); } });
function cerrarPrivTop() { // Escape cierra el modal de álbumes que esté arriba
    for (const id of ['privacidad-modal', 'reporte-modal', 'visor-priv', 'coment-modal', 'ap-modal', 'desbloqueo-modal', 'codigo-modal', 'album-modal']) {
        if ($(id).classList.contains('active')) { if (id === 'visor-priv') cerrarVisor(); else if (id === 'coment-modal') cerrarComentarios(); else $(id).classList.remove('active'); return true; }
    }
    return false;
}

// ---------- Subir al álbum: cifrar ANTES de que nada salga del navegador ----------
async function subirCifrado(ct, onProgress, ctl = {}) {
    if (!auth.currentUser) throw new Error('Aún no hay sesión. Recarga la página.');
    const idToken = await auth.currentUser.getIdToken();
    const fd = new FormData();
    fd.append('file', new Blob([ct], { type: 'application/octet-stream' }), 'cifrado.bin');
    fd.append('cifrado', '1'); // el Worker solo acepta bytes sin tipo si se declara que son cifrados
    const texto = await enviarConProgreso(`${WORKER_BASE}/upload`, fd, onProgress, { Authorization: `Bearer ${idToken}` }, ctl);
    let data; try { data = JSON.parse(texto); } catch { throw new Error('Respuesta inválida del servidor de subida'); }
    if (!data.fileId) throw new Error(data.error || 'No se obtuvo el file_id');
    return data.fileId;
}
async function subirPrivado(job, abortado) {
    const { id, mk } = job.destino;
    const archivo = job.file.type.startsWith('image/') ? await comprimirImagen(job.file) : job.file;
    if (abortado()) return;
    if (archivo.size > LIMITE_PRIVADO) throw new Error('El archivo pesa más de 19MB');
    const bytes = new Uint8Array(await archivo.arrayBuffer());
    const miniBlob = await miniaturaBlob(archivo, true).catch(() => null);
    const tomada = await fechaDeToma(job.file);
    const c = await cifrarBytes(mk, bytes, `${id}:archivo`); // desde aquí, lo que sale ya es ilegible
    const f = await subirCifrado(c.ct, (p) => { job.progreso = p; pintarFila(job); }, job.ctl);
    if (abortado()) return;
    let m = null, ivm = null;
    if (miniBlob) { const cm = await cifrarBytes(mk, new Uint8Array(await miniBlob.arrayBuffer()), `${id}:mini`); m = await subirCifrado(cm.ct, () => {}, job.ctl); ivm = aB64(cm.iv); }
    if (abortado()) return;
    // El título, el tipo y la fecha también viajan cifrados: Firebase solo ve texto sin sentido.
    const meta = await cifrarJSON(mk, { titulo: job.file.name.replace(/\.[^.]+$/, '').slice(0, 80), nombre: job.file.name, tipo: archivo.type.startsWith('image/') ? 'imagen' : 'video', mime: archivo.type, tomada }, `${id}:meta`);
    await esperar(Math.max(0, ultimaPublicacion + 3500 - Date.now())); // respeta el cooldown de las reglas
    if (abortado()) return;
    const batch = writeBatch(db);
    batch.set(doc(collection(db, 'albumes', id, 'items')), { f, iv: aB64(c.iv), ...(m ? { m, ivm } : {}), meta, tam: bytes.length, fecha: serverTimestamp() });
    batch.set(doc(db, 'limites', estado.user.uid), { ultima: serverTimestamp() });
    await batch.commit();
}

// =====================================================================
// NOVEDADES: versiones, próximas actualizaciones y eventos del sitio.
// Todos leen; solo el admin escribe (lo exige firestore.rules en el servidor, no solo esta interfaz).
// =====================================================================
const TIPOS_NOVEDAD = { version: 'Versión', proximamente: 'Próximamente', evento: 'Evento', aviso: 'Aviso' };
const msNovedad = (n) => n.fecha?.toMillis?.() ?? Date.now(); // mientras el servidor aún no pone la hora, se usa la del reloj local
onSnapshot(query(collection(db, 'novedades'), orderBy('fecha', 'desc'), limit(30)), (snap) => { // las 30 más recientes bastan; no se leen todas las demás
    novState.lista = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    pintarNovedades(); actualizarPuntoNovedades();
}, (err) => { console.error(err); mostrarToast('Error al cargar las novedades', 'error'); });

function pintarNovedades() {
    // Las fijadas arriba; dentro de cada grupo, las más recientes primero. Todo el texto entra por textContent (nunca como HTML).
    const lista = [...novState.lista].sort((a, b) => (b.fijada === true) - (a.fijada === true) || msNovedad(b) - msNovedad(a));
    $('nov-vacio').hidden = lista.length > 0;
    $('nov-lista').replaceChildren(...lista.map((n) => el('article', { class: 'nov-card' + (n.fijada ? ' fijada' : ''), 'data-id': n.id },
        el('div', { class: 'nov-cab' },
            el('span', { class: 'nov-tipo', text: tx(TIPOS_NOVEDAD[n.tipo] || 'Aviso') }),
            n.version ? el('span', { class: 'nov-version', text: `v${String(n.version).replace(/^v/i, '')}` }) : null,
            n.fijada ? el('span', { class: 'nov-fijada', title: tx('Fijada'), 'aria-label': tx('Fijada') }, icono('fas fa-thumbtack')) : null,
            el('time', { class: 'nov-fecha', text: fmtFecha(msNovedad(n)) })),
        el('h3', { class: 'nov-titulo', text: n.titulo }),
        el('p', { class: 'nov-texto', text: n.texto }),
        el('div', { class: 'nov-pie' },
            crearReacciones(n, 'novedades'), // las mismas reacciones con emoji que la galería
            el('button', { type: 'button', class: 'nov-coment-btn', onclick: () => abrirComentarios({ id: n.id, titulo: n.titulo, uid: null }, 'novedades') }, icono('far fa-comment'), el('span', { text: tx('Comentarios') })),
            esAdmin() ? el('div', { class: 'nov-acciones' }, btnCola('Editar novedad', icono('fas fa-pen'), () => editarNovedad(n)), btnCola('Eliminar novedad', icono('fas fa-trash'), () => eliminarNovedad(n))) : null))));
}
function pintarFormNov() { // el título y el botón cambian según estés creando o editando
    const ed = !!novState.editando;
    $('nov-form-titulo').textContent = tx(ed ? 'Editar novedad' : 'Publicar novedad');
    $('nov-publicar').textContent = tx(ed ? 'Guardar cambios' : 'Publicar');
    $('nov-cancelar').textContent = tx('Cancelar edición'); $('nov-cancelar').hidden = !ed;
}
function editarNovedad(n) {
    novState.editando = n;
    $('nov-tipo').value = n.tipo; $('nov-version').value = n.version || ''; $('nov-titulo').value = n.titulo; $('nov-texto').value = n.texto; $('nov-fijada').checked = !!n.fijada;
    pintarFormNov(); $('nov-titulo').focus();
}
function limpiarFormNov() { novState.editando = null; $('form-nov').reset(); $('nov-error').hidden = true; pintarFormNov(); }
$('nov-cancelar').addEventListener('click', limpiarFormNov);
$('form-nov').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = (m) => { $('nov-error').textContent = tx(m); $('nov-error').dataset.clave = m; $('nov-error').hidden = false; };
    if (!esAdmin()) return err('Solo el admin puede publicar novedades');
    const titulo = $('nov-titulo').value.trim(), texto = $('nov-texto').value.trim(), version = $('nov-version').value.trim();
    if (!titulo || !texto) return err('Escribe un título y el texto');
    const d = { titulo, texto, tipo: $('nov-tipo').value, fijada: $('nov-fijada').checked };
    $('nov-error').hidden = true; $('nov-publicar').disabled = true;
    try {
        if (novState.editando) {
            await updateDoc(doc(db, 'novedades', novState.editando.id), { ...d, version: version || deleteField() }); // sin versión: se borra el campo
            mostrarToast('Novedad actualizada', 'success');
        } else {
            const b = writeBatch(db);
            b.set(doc(collection(db, 'novedades')), { ...d, ...(version ? { version } : {}), fecha: serverTimestamp() });
            await b.commit(); mostrarToast('Novedad publicada', 'success');
        }
        limpiarFormNov();
    } catch (e2) { console.error(e2); err(tx('No se pudo guardar la novedad') + cod(e2)); }
    finally { $('nov-publicar').disabled = false; }
});
async function eliminarNovedad(n) {
    if (!(await confirmar('Eliminar novedad', tx('«{titulo}» se borrará para todos.', { titulo: n.titulo })))) return;
    try { await deleteDoc(doc(db, 'novedades', n.id)); mostrarToast('Novedad eliminada', 'success'); }
    catch (e) { console.error(e); mostrarToast(tx('No tienes permiso para hacer esto') + cod(e), 'error'); }
}
// Puntito en la pestaña cuando hay novedades que no has visto (se guarda en este dispositivo la fecha de la última que viste).
function actualizarPuntoNovedades() {
    const ultima = Math.max(0, ...novState.lista.map(msNovedad));
    const hay = ultima > (Number(ls.get('pf_nov_visto')) || 0) && estado.vista !== 'novedades';
    const b = document.querySelector('.vista[data-vista="novedades"]');
    b.classList.toggle('con-punto', hay); if (hay) b.title = tx('Hay novedades sin leer'); else b.removeAttribute('title');
}
function marcarNovedadesVistas() { ls.set('pf_nov_visto', String(Math.max(0, ...novState.lista.map(msNovedad)))); actualizarPuntoNovedades(); }

// =====================================================================
// COMENTARIOS de las publicaciones de la galería pública (los álbumes privados no tienen).
// Cada comentario es un documento en galeria/{id}/comentarios. Leer es público; escribir pide una sesión (la anónima basta)
// y las reglas exigen texto corto, tu propio uid y el mismo ritmo anti-spam que las subidas.
// =====================================================================
const MAX_COMENT = 280;
const fmtFechaHora = (ms) => new Intl.DateTimeFormat(localeActual(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(ms);
function abrirComentarios(item, col = 'galeria') { // col: 'galeria' (publicaciones) o 'novedades'
    cerrarComentarios(); // si había otra publicación abierta, se deja de escuchar
    comentActual = { id: item.id, col, titulo: item.titulo, duenoPost: item.uid ?? null, items: [], unsub: null }; // una novedad no tiene "dueño": solo el autor del comentario y el admin pueden borrar
    $('coment-post').textContent = item.titulo; // el título lo escribió un usuario: solo textContent
    $('coment-alias').value = ls.get('pf_alias') || ''; $('coment-texto').value = ''; $('coment-error').hidden = true; actualizarContador();
    $('coment-modal').classList.add('active'); $('coment-texto').focus();
    comentActual.unsub = onSnapshot(query(collection(db, col, item.id, 'comentarios'), orderBy('fecha', 'asc')), (snap) => {
        if (comentActual?.id !== item.id) return; // por si llega tarde, cuando ya abriste otra publicación
        comentActual.items = snap.docs.map((d) => ({ id: d.id, ...d.data() })); refrescarComentarios();
    }, (err) => { console.error(err); mostrarToast('No se pudieron cargar los comentarios', 'error'); });
}
function cerrarComentarios() { comentActual?.unsub?.(); comentActual = null; $('coment-modal').classList.remove('active'); }
function refrescarComentarios() {
    const c = comentActual; if (!c) return;
    $('coment-vacio').hidden = c.items.length > 0;
    $('coment-lista').replaceChildren(...c.items.map((m) => {
        const mio = !!estado.user && m.uid === estado.user.uid;
        const puedeBorrar = mio || esAdmin() || (!!estado.user && c.duenoPost === estado.user.uid); // las reglas lo vuelven a comprobar en el servidor
        return el('li', { class: 'coment' + (mio ? ' mio' : '') },
            el('div', { class: 'coment-cab' },
                el('strong', { text: m.alias || tx('Anónimo') }), mio ? el('span', { text: tx('(tú)') }) : null,
                el('time', { text: fmtFechaHora(m.fecha?.toMillis?.() ?? Date.now()) }),
                !mio ? btnCola('Reportar', icono('far fa-flag'), () => abrirReporte({ tipo: 'comentario', objetoId: m.id, padreId: c.id, coleccion: c.col, titulo: String(m.texto).slice(0, 80) })) : null,
                puedeBorrar ? btnCola('Eliminar comentario', icono('fas fa-trash'), () => eliminarComentario(m)) : null),
            el('p', { class: 'coment-texto', text: m.texto }));
    }));
    $('coment-lista').scrollTop = $('coment-lista').scrollHeight;
}
async function eliminarComentario(m) {
    if (!comentActual) return;
    try { await deleteDoc(doc(db, comentActual.col, comentActual.id, 'comentarios', m.id)); mostrarToast('Comentario eliminado', 'success'); }
    catch (e) { console.error(e); mostrarToast(tx('No se pudo eliminar el comentario') + cod(e), 'error'); }
}
function actualizarContador() { $('coment-contador').textContent = `${$('coment-texto').value.length} / ${MAX_COMENT}`; }
$('coment-texto').addEventListener('input', actualizarContador);
$('coment-cerrar').addEventListener('click', cerrarComentarios);
$('form-coment').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = comentActual; if (!c) return;
    const err = (m) => { $('coment-error').textContent = tx(m); $('coment-error').dataset.clave = m; $('coment-error').hidden = false; };
    const texto = $('coment-texto').value.trim(), alias = $('coment-alias').value.trim();
    if (!texto) return err('Escribe algo antes de enviar');
    if (!estado.user) return err('Aún no hay sesión. Recarga la página.');
    $('coment-error').hidden = true; ls.set('pf_alias', alias);
    $('coment-enviar').disabled = true; $('coment-enviar').textContent = tx('Enviando…');
    try {
        await esperar(Math.max(0, ultimaPublicacion + 3500 - Date.now())); // respeta el cooldown de las reglas
        const b = writeBatch(db);
        b.set(doc(collection(db, c.col, c.id, 'comentarios')), { texto, ...(alias ? { alias } : {}), uid: estado.user.uid, fecha: serverTimestamp() });
        b.set(doc(db, 'limites', estado.user.uid), { ultima: serverTimestamp() }); // la marca de "última publicación" que comprueban las reglas
        await b.commit(); ultimaPublicacion = Date.now();
        $('coment-texto').value = ''; actualizarContador();
    } catch (e2) { console.error(e2); err(tx('No se pudo enviar el comentario') + cod(e2)); }
    finally { $('coment-enviar').disabled = false; $('coment-enviar').textContent = tx('Enviar'); }
});

// =====================================================================
// ÁLBUMES PÚBLICOS: carpetas con título dentro de la galería pública ("Mis vacaciones").
// Cualquiera puede crear uno y subirle fotos y videos; solo su creador (o el admin) puede añadirle, editarlo o borrarlo.
// Las fotos de un álbum son publicaciones normales de "galeria" con un campo extra "album": por eso conservan reacciones, comentarios,
// papelera, lightbox y enlaces sin escribir nada de eso otra vez. Ver un álbum = la misma galería, filtrada.
// (Son "function" y no "const" a propósito: algunas se llaman muy pronto, antes de que el resto del archivo termine de ejecutarse.)
// =====================================================================
function albumPorId(id) { return albumesPub.lista.find((a) => a.id === id) || albumesPub.extra.get(id); }
function albumExiste(id) { return !!albumPorId(id); }
function puedeEditarAlbum(a) { return !!a && !!estado.user && (a.uid === estado.user.uid || esAdmin()); } // las reglas lo vuelven a comprobar en el servidor
function albumPubParaSubir() { const a = albumActivoId && albumPorId(albumActivoId); return puedeEditarAlbum(a) ? { id: a.id, titulo: a.titulo } : null; }
// ¿Se muestra esta publicación en la vista actual? Dentro de un álbum: solo las suyas. En la galería general: las que NO están en un álbum.
// Si su álbum ya no existe, vuelven a la general. Mientras los álbumes no han cargado, las de álbum se esconden (así no parpadean en la general).
function perteneceAVista(i) {
    if (albumActivoId) return i.album === albumActivoId;
    return !(i.album && (!albumesPub.listo || albumesPub.hayMas || albumExiste(i.album))); // con la lista de álbumes recortada, uno que no vemos puede existir: no se trata como "huérfana"
}
function textoConteo(a, n) { // con la galería recortada, el número de un álbum que no estás mirando puede quedarse corto: se muestra con "+"
    if (fuentes.hayMas && a.id !== albumActivoId) return n === 0 ? tx('Ver el álbum') : tx('{n}+ elementos', { n });
    return n === 0 ? tx('Álbum vacío') : n === 1 ? tx('1 elemento') : tx('{n} elementos', { n });
}
function resumenAlbum(a) {
    const its = estado.items.filter((i) => i.album === a.id && !i.borrado);
    return { n: its.length, portada: its.find((i) => i.thumb) || its.find((i) => detectarTipo(i.url, i.tipo) === 'imagen') || null };
}
function suscribirAlbumes() {
albumesPub.unsub?.();
albumesPub.unsub = onSnapshot(query(collection(db, 'albumesPublicos'), orderBy('fecha', 'desc'), limit(albumesPub.limite)), (snap) => {
    albumesPub.lista = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    const primera = !albumesPub.listo; albumesPub.listo = true; albumesPub.hayMas = snap.size >= albumesPub.limite; actualizarMasAlbumes();
    if (albumActivoId && !albumExiste(albumActivoId)) { // lo borraron mientras lo mirabas
        albumActivoId = null; if (estado.vista === 'albumes') { cambiarVista('albumes'); mostrarToast('Este álbum ya no existe', 'warning'); }
    }
    mostrarPagina(); pintarAlbumesPub(); actualizarBannerAlbum();
    if (primera) { irAPublicacion(); abrirAlbumPorHash(); } // si entraron por un enlace #p/<id> o #a/<id>, ahora ya sabemos adónde ir
}, (err) => { console.error(err); albumesPub.listo = true; mostrarPagina(); mostrarToast('Error al cargar los álbumes', 'error'); });
}
suscribirAlbumes();
function actualizarMasAlbumes() { $('ap-mas').hidden = !albumesPub.hayMas; $('ap-mas').disabled = false; }
$('ap-mas').addEventListener('click', () => { $('ap-mas').disabled = true; albumesPub.limite += 50; suscribirAlbumes(); });

function pintarAlbumesPub() {
    $('ap-vacio').hidden = albumesPub.lista.length > 0;
    $('ap-lista').replaceChildren(...albumesPub.lista.map((a) => {
        const { n, portada } = resumenAlbum(a);
        const im = el('img', { alt: '', loading: 'lazy' });
        if (portada) resolverMedia(portada.thumb || portada.url).then((u) => { im.src = u; }).catch(() => {});
        return el('button', { type: 'button', class: 'ap-card', 'data-id': a.id, 'aria-label': tx('Abrir álbum «{titulo}»', { titulo: a.titulo }), onclick: () => abrirAlbumPub(a.id) },
            el('div', { class: 'ap-portada' }, portada ? im : icono('far fa-images')),
            el('div', { class: 'ap-info' },
                el('strong', { text: a.titulo }), // el título lo escribió un usuario: solo textContent
                el('span', { class: 'ap-meta', text: textoConteo(a, n) }),
                el('span', { class: 'ap-meta', text: fmtFecha(a.fecha?.toMillis?.() ?? Date.now()) }),
                estado.user && a.uid === estado.user.uid ? el('span', { class: 'ap-meta ap-tuyo', text: tx('Tuyo') }) : null));
    }));
}
function actualizarBannerAlbum() {
    const a = albumActivoId ? albumPorId(albumActivoId) : null, en = !!a && estado.vista === 'albumes', puede = puedeEditarAlbum(a);
    $('ap-banner').hidden = !en; $('galeria-toolbar').hidden = en;
    $('btn-abrir-modal').hidden = en && !puede; // en un álbum ajeno no hay botón de subir
    if (!en) return;
    $('ap-titulo').textContent = a.titulo; $('ap-desc').textContent = a.descripcion || ''; $('ap-desc').hidden = !a.descripcion;
    $('ap-nota').hidden = puede; $('ap-editar').hidden = !puede; $('ap-eliminar').hidden = !puede; $('ap-reportar').hidden = puede;
}
function abrirAlbumPub(id, escribirHash = true) {
    albumActivoId = id; cambiarVista('albumes', true);
    if (escribirHash) history.replaceState(null, '', `#a/${id}`); // la dirección apunta al álbum: se puede compartir
    document.documentElement.scrollTop = 0;
}
const leerHashAlbum = () => (location.hash.match(/^#a\/([\w-]+)$/) || [])[1] || null;
function abrirAlbumPorHash() {
    const id = leerHashAlbum(); if (!id || albumActivoId === id) return;
    if (albumExiste(id)) abrirAlbumPub(id, false);
    else if (albumesPub.listo && albumesPub.hayMas && !albumesPub.faltan.has(id)) asegurarAlbum(id).then((a) => { if (a) abrirAlbumPub(id, false); }); // un álbum antiguo, fuera de los cargados
}
window.addEventListener('hashchange', () => abrirAlbumPorHash());
$('ap-volver').addEventListener('click', () => cambiarVista('albumes'));
async function compartirAlbum(a) {
    const link = `${location.origin}${location.pathname}#a/${a.id}`;
    if (navigator.share) {
        try { await navigator.share({ title: a.titulo, text: tx('Álbum «{titulo}» en Pollita Feliz', { titulo: a.titulo }), url: link }); return; }
        catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(link); mostrarToast('Enlace copiado', 'success'); }
    catch { window.prompt(tx('Copia este enlace:'), link); }
}
$('ap-compartir').addEventListener('click', () => { const a = albumPorId(albumActivoId); if (a) compartirAlbum(a); });

// ---- Crear / editar ----
function pintarModalAP() { $('ap-modal-titulo').textContent = tx(apEditando ? 'Editar álbum' : 'Nuevo álbum público'); $('ap-guardar').textContent = tx(apEditando ? 'Guardar cambios' : 'Crear álbum'); }
function abrirModalAP(a = null) {
    apEditando = a; $('ap-input-titulo').value = a?.titulo || ''; $('ap-input-desc').value = a?.descripcion || ''; $('ap-error').hidden = true;
    pintarModalAP(); $('ap-modal').classList.add('active'); $('ap-input-titulo').focus();
}
$('ap-crear').addEventListener('click', () => abrirModalAP());
$('ap-editar').addEventListener('click', () => { const a = albumPorId(albumActivoId); if (a) abrirModalAP(a); });
$('ap-cerrar').addEventListener('click', () => $('ap-modal').classList.remove('active'));
$('ap-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = (m) => { $('ap-error').textContent = tx(m); $('ap-error').dataset.clave = m; $('ap-error').hidden = false; };
    if (!estado.user) return err('Aún no hay sesión. Recarga la página.');
    const titulo = $('ap-input-titulo').value.trim(), descripcion = $('ap-input-desc').value.trim();
    if (!titulo) return err('Escribe un título para el álbum');
    $('ap-error').hidden = true; $('ap-guardar').disabled = true;
    try {
        if (apEditando) {
            if (!puedeEditarAlbum(apEditando)) return err('No tienes permiso para editar esto');
            await updateDoc(doc(db, 'albumesPublicos', apEditando.id), { titulo, descripcion: descripcion || deleteField() }); // sin descripción: se borra el campo
            mostrarToast('Álbum actualizado', 'success'); $('ap-modal').classList.remove('active');
        } else {
            await esperar(Math.max(0, ultimaPublicacion + 3500 - Date.now())); // respeta el cooldown de las reglas
            const b = writeBatch(db), ref = doc(collection(db, 'albumesPublicos'));
            b.set(ref, { titulo, ...(descripcion ? { descripcion } : {}), uid: estado.user.uid, fecha: serverTimestamp() });
            b.set(doc(db, 'limites', estado.user.uid), { ultima: serverTimestamp() });
            await b.commit(); ultimaPublicacion = Date.now();
            mostrarToast('Álbum creado', 'success'); $('ap-modal').classList.remove('active');
            abrirAlbumPub(ref.id); // se abre vacío, listo para subirle cosas
        }
    } catch (e2) { console.error(e2); err(tx('No se pudo guardar el álbum') + cod(e2)); }
    finally { $('ap-guardar').disabled = false; }
});

// ---- Eliminar: el álbum desaparece y sus archivos van a la PAPELERA (el admin puede restaurarlos; si el álbum ya no existe, vuelven a la galería general) ----
async function eliminarAlbumPub(a) {
    if (!a) return;
    const its = estado.items.filter((i) => i.album === a.id && !i.borrado);
    const msg = its.length ? tx('Se borrarán el álbum «{titulo}» y sus {n} archivos (irán a la papelera).', { titulo: a.titulo, n: its.length }) : tx('Se borrará el álbum «{titulo}».', { titulo: a.titulo });
    if (!(await confirmar('Eliminar álbum', msg))) return;
    try {
        for (let i = 0; i < its.length; i += 400) { // Firestore admite hasta 500 operaciones por lote
            const b = writeBatch(db); its.slice(i, i + 400).forEach((it) => b.update(doc(db, 'galeria', it.id), { borrado: true })); await b.commit();
        }
        await deleteDoc(doc(db, 'albumesPublicos', a.id));
        mostrarToast('Álbum eliminado', 'success'); cambiarVista('albumes');
    } catch (e) { console.error(e); mostrarToast(tx('No se pudo eliminar el álbum') + cod(e), 'error'); }
}
$('ap-eliminar').addEventListener('click', () => eliminarAlbumPub(albumPorId(albumActivoId)));

// =====================================================================
// REPORTES: cualquiera puede avisar de algo que incumple las reglas; SOLO el admin los ve (lo exigen las reglas del servidor).
// El id del documento es  tipo_objeto_uid:  así cada persona reporta cada cosa una sola vez, sin necesidad de código extra.
// =====================================================================
const MOTIVOS_REPORTE = ['menores', 'ilegal', 'sexual', 'violencia', 'acoso', 'privacidad', 'copyright', 'spam', 'otro'];
const MOTIVO_TEXTO = { menores: 'Muestra o pone en riesgo a un menor', ilegal: 'Contenido ilegal', sexual: 'Contenido sexual o desnudez', violencia: 'Violencia o contenido perturbador', acoso: 'Acoso, odio o amenazas', privacidad: 'Muestra a alguien sin su permiso o datos personales', copyright: 'Infringe derechos de autor', spam: 'Spam, estafa o engaño', otro: 'Otro motivo' };
const TIPO_REPORTE_TEXTO = { publicacion: 'Publicación', album: 'Álbum', comentario: 'Comentario' };
const esUrgente = (r) => r.estado === 'abierto' && (r.motivo === 'menores' || r.motivo === 'ilegal');
let reportando = null; // lo que se está reportando: { tipo, objetoId, padreId?, titulo }
let reportesEnviados = new Set(); try { reportesEnviados = new Set(JSON.parse(ls.get('pf_reportes') || '[]')); } catch { /* lista dañada: se empieza de cero */ }
function recordarReporte(clave) { reportesEnviados.add(clave); ls.set('pf_reportes', JSON.stringify([...reportesEnviados].slice(-300))); }
function abrirReporte(obj) {
    if (reportesEnviados.has(`${obj.tipo}_${obj.objetoId}`)) return mostrarToast('Ya reportaste esto. Gracias', 'info');
    reportando = obj; $('reporte-objeto').textContent = obj.titulo || ''; $('form-reporte').reset(); $('reporte-error').hidden = true;
    $('reporte-modal').classList.add('active');
}
$('reporte-cerrar').addEventListener('click', () => { $('reporte-modal').classList.remove('active'); reportando = null; });
$('form-reporte').addEventListener('submit', async (e) => {
    e.preventDefault();
    const o = reportando; if (!o) return;
    const err = (m) => { $('reporte-error').textContent = tx(m); $('reporte-error').dataset.clave = m; $('reporte-error').hidden = false; };
    const motivo = new FormData($('form-reporte')).get('motivo');
    if (!MOTIVOS_REPORTE.includes(motivo)) return err('Elige un motivo');
    if (!estado.user) return err('Aún no hay sesión. Recarga la página.');
    const detalle = $('reporte-detalle').value.trim(), clave = `${o.tipo}_${o.objetoId}`;
    $('reporte-error').hidden = true; $('reporte-enviar').disabled = true;
    try {
        await esperar(Math.max(0, ultimaPublicacion + 3500 - Date.now())); // mismo ritmo anti-spam que lo demás
        const b = writeBatch(db);
        b.set(doc(db, 'reportes', `${clave}_${estado.user.uid}`), { tipo: o.tipo, objetoId: o.objetoId, ...(o.padreId ? { padreId: o.padreId } : {}), ...(o.coleccion && o.coleccion !== 'galeria' ? { coleccion: o.coleccion } : {}), motivo, ...(detalle ? { detalle } : {}),
            ...(o.titulo ? { titulo: String(o.titulo).slice(0, 80) } : {}), uid: estado.user.uid, estado: 'abierto', fecha: serverTimestamp() });
        b.set(doc(db, 'limites', estado.user.uid), { ultima: serverTimestamp() });
        await b.commit(); ultimaPublicacion = Date.now(); recordarReporte(clave);
        $('reporte-modal').classList.remove('active'); reportando = null; mostrarToast('Reporte enviado. Gracias por ayudar a cuidar el sitio.', 'success');
    } catch (e2) { console.error(e2); err(tx('No se pudo enviar el reporte. Si ya lo reportaste antes, ya lo tenemos.') + cod(e2)); }
    finally { $('reporte-enviar').disabled = false; }
});
$('ap-reportar').addEventListener('click', () => { const a = albumPorId(albumActivoId); if (a) abrirReporte({ tipo: 'album', objetoId: a.id, titulo: a.titulo }); });

// ---- Panel del admin ----
function gestionarReportes() { // se ejecuta cada vez que cambia quién eres: solo el admin escucha los reportes
    const admin = esAdmin();
    $('tab-reportes').hidden = !admin;
    if (admin && !reportesAdmin.unsub) {
        reportesAdmin.unsub = onSnapshot(query(collection(db, 'reportes'), orderBy('fecha', 'desc')), (snap) => {
            reportesAdmin.lista = snap.docs.map((d) => ({ ...d.data(), id: d.id })); pintarReportes(); actualizarTabReportes();
        }, (err) => { console.error(err); mostrarToast('Error al cargar los reportes', 'error'); });
    } else if (!admin && reportesAdmin.unsub) {
        reportesAdmin.unsub(); reportesAdmin.unsub = null; reportesAdmin.lista = []; pintarReportes(); actualizarTabReportes();
        if (estado.vista === 'reportes') cambiarVista('publico');
    }
}
function actualizarTabReportes() {
    const abiertos = reportesAdmin.lista.filter((r) => r.estado === 'abierto'), n = $('reportes-n');
    n.textContent = String(abiertos.length); n.hidden = abiertos.length === 0;
}
$('rep-filtro').addEventListener('change', () => { reportesAdmin.filtro = $('rep-filtro').value; pintarReportes(); });
function reporteExiste(r) { // ¿lo reportado sigue estando en el sitio? Si no está cargado, se pide suelto (y mientras tanto se asume que sí)
    if (r.tipo === 'publicacion') {
        const item = estado.items.find((i) => i.id === r.objetoId);
        if (item) return !item.borrado;
        if (!fuentes.faltan.has(r.objetoId)) { asegurarItem(r.objetoId).then(() => pintarReportes()); return true; }
        return false;
    }
    if (r.tipo === 'album') {
        if (albumExiste(r.objetoId)) return true;
        if (albumesPub.hayMas && !albumesPub.faltan.has(r.objetoId)) { asegurarAlbum(r.objetoId).then(() => pintarReportes()); return true; }
        return false;
    }
    return true; // un comentario no se puede comprobar sin abrir su publicación: se intenta y, si no existe, el servidor responde
}
function pintarReportes() {
    const todos = reportesAdmin.lista, visibles = todos.filter((r) => reportesAdmin.filtro === 'todos' || r.estado === 'abierto');
    visibles.sort((a, b) => esUrgente(b) - esUrgente(a) || (b.fecha?.toMillis?.() ?? 0) - (a.fecha?.toMillis?.() ?? 0)); // urgentes primero, luego los más nuevos
    $('rep-vacio').hidden = visibles.length > 0;
    $('rep-lista').replaceChildren(...visibles.map((r) => {
        const otros = todos.filter((x) => x.tipo === r.tipo && x.objetoId === r.objetoId && x.estado === 'abierto').length;
        const abierto = r.estado === 'abierto', existe = reporteExiste(r);
        const acc = [];
        if (abierto) {
            if (existe && r.tipo !== 'comentario') acc.push(btnCola('Ver', icono('fas fa-eye'), () => verReportado(r)));
            if (existe && r.tipo === 'publicacion') acc.push(btnCola('A la papelera', icono('fas fa-trash'), () => accionReporte(r, 'papelera')));
            if (existe && r.tipo === 'album') acc.push(btnCola('Eliminar álbum', icono('fas fa-trash'), () => accionReporte(r, 'album')));
            if (r.tipo === 'comentario') acc.push(btnCola('Eliminar comentario', icono('fas fa-trash'), () => accionReporte(r, 'comentario')));
            acc.push(btnCola('Resolver', icono('fas fa-check'), () => accionReporte(r, 'resolver')), btnCola('Descartar', icono('fas fa-xmark'), () => accionReporte(r, 'descartar')));
        }
        return el('article', { class: 'rep-card' + (esUrgente(r) ? ' urgente' : '') + (abierto ? '' : ' cerrado'), 'data-id': r.id },
            el('div', { class: 'rep-cab' },
                el('span', { class: 'rep-motivo', text: tx(MOTIVO_TEXTO[r.motivo] || 'Otro motivo') }),
                el('span', { text: tx(TIPO_REPORTE_TEXTO[r.tipo] || 'Publicación') }),
                esUrgente(r) ? el('span', { text: tx('Urgente') }) : null,
                !abierto ? el('span', { text: tx(r.estado === 'resuelto' ? 'Resuelto' : 'Descartado') }) : null,
                el('time', { class: 'rep-fecha', text: fmtFechaHora(r.fecha?.toMillis?.() ?? Date.now()) })),
            el('p', { class: 'rep-titulo', text: r.titulo || '' }), // lo escribió un usuario: solo textContent
            r.detalle ? el('p', { class: 'rep-detalle', text: r.detalle }) : null,
            (abierto && otros > 1) ? el('p', { class: 'rep-detalle', text: tx('{n} reportes de este contenido', { n: otros }) }) : null,
            (abierto && !existe) ? el('p', { class: 'rep-detalle', text: tx('Ya no está visible') }) : null,
            acc.length ? el('div', { class: 'rep-acciones' }, ...acc) : null);
    }));
}
async function cerrarReportesDe(tipo, objetoId, nuevo) { // al actuar sobre un contenido, se cierran TODOS sus reportes abiertos
    const afectados = reportesAdmin.lista.filter((r) => r.tipo === tipo && r.objetoId === objetoId && r.estado === 'abierto');
    for (let i = 0; i < afectados.length; i += 400) { const b = writeBatch(db); afectados.slice(i, i + 400).forEach((r) => b.update(doc(db, 'reportes', r.id), { estado: nuevo })); await b.commit(); }
}
function verReportado(r) {
    if (r.tipo === 'album') { abrirAlbumPub(r.objetoId); return; }
    cambiarVista('publico'); location.hash = `#p/${r.objetoId}`; // irAPublicacion abre su álbum, si lo tiene, y la foto
}
async function accionReporte(r, accion) {
    try {
        if (accion === 'papelera') { await updateDoc(doc(db, 'galeria', r.objetoId), { borrado: true }); await cerrarReportesDe(r.tipo, r.objetoId, 'resuelto'); mostrarToast('Movida a la papelera', 'success'); }
        else if (accion === 'album') { const a = albumPorId(r.objetoId); if (a) await eliminarAlbumPub(a); if (!albumExiste(r.objetoId)) await cerrarReportesDe('album', r.objetoId, 'resuelto'); }
        else if (accion === 'comentario') { await deleteDoc(doc(db, r.coleccion || 'galeria', r.padreId, 'comentarios', r.objetoId)); await cerrarReportesDe(r.tipo, r.objetoId, 'resuelto'); mostrarToast('Comentario eliminado', 'success'); }
        else { await cerrarReportesDe(r.tipo, r.objetoId, accion === 'resolver' ? 'resuelto' : 'descartado'); mostrarToast('Reporte cerrado', 'success'); }
    } catch (e) { console.error(e); mostrarToast(tx('No se pudo completar la acción') + cod(e), 'error'); }
}

// =====================================================================
// IDIOMAS (español / inglés). El diccionario vive en i18n.js: tx('texto en español') devuelve la traducción.
// Lo que está en el HTML se traduce solo (data-i18n); lo que el JS escribe en pantalla se vuelve a dibujar aquí.
// =====================================================================
const tituloSubida = () => estado.destino ? tx('Subir a «{nombre}»', { nombre: estado.destino.nombre }) : estado.albumSubida ? tx('Subir a «{nombre}»', { nombre: estado.albumSubida.titulo }) : tx('Subir al rollo');
function aplicarIdioma(l, guardar = true) {
    setIdioma(l, guardar);
    traducirDocumento();
    const b = $('btn-idioma');
    b.textContent = idiomaActual() === 'en' ? 'ES' : 'EN'; // el botón muestra el idioma al que se cambia
    b.title = tx(idiomaActual() === 'en' ? 'Cambiar a español' : 'Cambiar a inglés'); b.setAttribute('aria-label', b.title);
    // Lo que no está en el HTML se redibuja en el idioma nuevo:
    aplicarTema(document.documentElement.dataset.tema || 'oscuro', false);
    actualizarUIAdmin(); actualizarBoton(); renderPrevias(); mostrarPagina(); pintarAlbumes(); etiquetaMetodo();
    $('subida-titulo').textContent = tituloSubida();
    pintarFormNov(); pintarNovedades(); actualizarPuntoNovedades(); refrescarComentarios(); pintarAlbumesPub(); actualizarBannerAlbum(); pintarModalAP(); pintarReportes(); actualizarTabReportes(); // novedades, comentarios, álbumes y reportes se redibujan en el idioma nuevo
    estado.cola.forEach((j) => { j.estadoBotones = null; pintarFila(j); });
    if (estado.privado) pintarGridPrivado();
    if (!$('album-crear').disabled) $('album-crear').textContent = tx('Crear álbum');        // botones con texto fijo en el HTML que el JS solo cambia al enviar
    if (!$('desbloqueo-ok').disabled) $('desbloqueo-ok').textContent = tx('Desbloquear');
    for (const id of ['album-error', 'codigo-error', 'desbloqueo-error', 'nov-error', 'coment-error', 'ap-error']) { const e = $(id); if (!e.hidden && e.dataset.clave) e.textContent = tx(e.dataset.clave); } // un mensaje ya mostrado se traduce también
    if ($('lightbox').classList.contains('active')) pintarLightbox();
    if (albumPorAbrir) { // la ventana de desbloqueo (abierta o no) se redibuja, conservando lo que ya escribiste y el error mostrado
        const v = $('desbloqueo-input').value, oculto = $('desbloqueo-error').hidden, clave = $('desbloqueo-error').dataset.clave;
        configurarDesbloqueo(); $('desbloqueo-input').value = v;
        if (!oculto && clave) { $('desbloqueo-error').textContent = tx(clave); $('desbloqueo-error').hidden = false; }
    } else { // todavía no se abrió ningún álbum: los textos que trae el HTML por defecto
        $('desbloqueo-titulo').textContent = tx('Desbloquear álbum'); $('desbloqueo-recup').textContent = tx('Usé una clave de recuperación'); $('desbloqueo-input').placeholder = tx('Frase secreta');
    }
}
$('btn-idioma').addEventListener('click', () => aplicarIdioma(idiomaActual() === 'es' ? 'en' : 'es'));
aplicarIdioma(idiomaInicial(), false); // al cargar: el idioma guardado o, si no hay, el del navegador (sin guardarlo todavía)

// ---------- Privacidad y reglas (resumen informativo, no es un documento legal) ----------
$('btn-privacidad').addEventListener('click', () => $('privacidad-modal').classList.add('active'));
$('privacidad-cerrar').addEventListener('click', () => $('privacidad-modal').classList.remove('active'));

// ---------- App instalable (PWA): el service worker se registra al terminar de cargar la página ----------
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch((e) => console.warn('No se pudo registrar el service worker:', e)); });
}

console.log('%cPollita Feliz', 'color:#e91e63;font-size:14px;font-weight:bold;');
