// =====================================================================
// sw.js — service worker de Pollita Feliz (lo que hace que el navegador ofrezca "Instalar aplicación").
//
// Estrategia: RED PRIMERO. Siempre se intenta bajar la versión más nueva del sitio; la copia guardada solo se usa si no hay conexión.
// Así, cuando subes una versión nueva, la gente la recibe de inmediato (nunca se queda "pegada" en la anterior).
// Solo toca archivos de ESTE sitio: Firebase, el Worker, las fuentes y los íconos externos ni los miramos.
//
// Honestidad: sin conexión solo se puede abrir el "cascarón" del sitio; las fotos y los datos vienen de Internet, y los módulos de Firebase
// tampoco se guardan. El valor real de este archivo es que el sitio se pueda INSTALAR como aplicación.
// =====================================================================
const VERSION = 'pf-v1.0.2-beta'; // cambia el nombre para que los navegadores borren la copia antigua
const NUCLEO = ['./', 'index.html', 'css/style.css', 'js/script.js', 'js/cripto.js', 'js/i18n.js', 'js/config.js', 'manifest.webmanifest', 'img/favicon.svg', 'img/icon-192.png', 'img/icon-512.png'];

self.addEventListener('install', (e) => {
    // allSettled: si un archivo del núcleo faltara, los demás igual se guardan (addAll cancelaría todo por uno solo)
    e.waitUntil(caches.open(VERSION).then((c) => Promise.allSettled(NUCLEO.map((u) => c.add(u)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
    e.waitUntil(caches.keys()
        .then((claves) => Promise.all(claves.filter((k) => k.startsWith('pf-') && k !== VERSION).map((k) => caches.delete(k))))
        .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
    const peticion = e.request;
    if (peticion.method !== 'GET') return;                              // subidas y escrituras: nunca
    const url = new URL(peticion.url);
    if (url.origin !== self.location.origin) return;                    // Firebase, Cloudflare, fuentes...: el navegador las pide como siempre
    e.respondWith((async () => {
        try {
            const respuesta = await fetch(peticion);
            if (respuesta.ok && respuesta.type === 'basic') {
                const copia = respuesta.clone();
                caches.open(VERSION).then((c) => c.put(peticion, copia)).catch(() => { /* p. ej. respuestas parciales: no se guardan */ });
            }
            return respuesta;
        } catch {                                                       // sin conexión
            const guardada = await caches.match(peticion);
            if (guardada) return guardada;
            if (peticion.mode === 'navigate') { const inicio = await caches.match('index.html'); if (inicio) return inicio; }
            return Response.error();
        }
    })());
});
