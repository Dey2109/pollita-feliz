# 🎞️ Pollita Feliz

Galería compartida de fotos y videos con estética de cuarto oscuro, más **álbumes privados cifrados**, **álbumes públicos**, **reportes y moderación**, **comentarios**, **novedades del sitio** y **español / inglés**.
Sitio estático (HTML + CSS + JS, sin compilar).

## Estructura

```
PollitaF/
├── index.html            Página única: portada, galería, álbumes privados, modales y lightbox
├── 404.html              Página de error con la misma estética (sirve en cualquier ruta)
├── manifest.webmanifest  Datos para instalar el sitio como app
├── sw.js                 Service worker (hace instalable el sitio): red primero, copia solo si no hay conexión
├── _headers              Cabeceras de Netlify (sw.js y el manifiesto nunca se quedan guardados)
├── _redirects            Regla de Netlify para mostrar 404.html en rutas inexistentes
├── css/
│   └── style.css         Todo el diseño (variables de color al inicio)
├── js/
│   ├── config.js         Firebase, App Check y dirección del Worker (NO hay secretos). Es TUYO: no viene en el zip
│   ├── script.js         Lógica: Firestore, subidas, filtros, reacciones, editor, álbumes privados
│   ├── cripto.js         Cifrado de los álbumes privados (WebCrypto: PBKDF2 + AES-GCM)
│   └── i18n.js           Diccionario y funciones de idiomas (español / inglés)
├── img/                  Íconos, favicon y la imagen para compartir el link (preview.png)
├── backend/              Lo que NO es la página: se pega en otros servicios
│   ├── worker.js         Servidor en Cloudflare: guarda el token de Telegram
│   └── firestore.rules   Reglas de seguridad: se pegan en Firebase -> Firestore -> Reglas
├── tests/                Pruebas automáticas (ver tests/README.md)
├── .gitignore
└── README.md
```

## Dónde vive cada cosa
| Qué | Dónde | ¿Secreto? |
|---|---|---|
| Fotos y videos públicos | Telegram (vía Worker) y Catbox (>20 MB) | No |
| Archivos de álbumes privados | Telegram (vía Worker), **cifrados en el navegador** | Ilegibles sin tu secreto |
| Datos de cada publicación | Firebase Firestore | No |
| Token del bot y chat id | Cloudflare (Variables and Secrets) | **SÍ** |
| firebaseConfig, clave de App Check, URL del Worker | `js/config.js` | No (son públicos) |

**Regla de oro:** ningún secreto en este repositorio. Antes de cada commit: `git grep -n "botToken"` no debe devolver nada.

## Álbumes privados (resumen)
Una llave maestra aleatoria cifra cada archivo en el navegador; esa llave se guarda "envuelta" con tu frase o PIN y con una clave de
recuperación. Sin el secreto y sin la clave de recuperación, **nadie** puede recuperar el contenido. Se bloquean solos por inactividad.
Para apagar la función: `ALBUMES_PRIVADOS = false` en `js/script.js`.

## Versión 1.0.2-beta (novedades)
- **Carga por tramos:** la galería pide las 150 publicaciones más recientes (y 50 álbumes, 30 novedades) en lugar de toda la base de datos; "Cargar más" trae el resto.
  Un álbum, un enlace `#p/` o un reporte sobre algo antiguo se rescatan con su propia consulta. Los conteos de álbumes se muestran con "+" cuando hay más sin cargar.
  Límites a tener presentes: la búsqueda y el detector de duplicados solo miran lo cargado.
- **Service worker (`sw.js`):** el navegador ofrece instalar el sitio como app. Estrategia red primero; sin conexión solo abre el "cascarón" (las fotos y Firebase necesitan Internet).
- **Worker:** el `file_id` de un video se acepta venga como `document`, `video`, `animation` o `video_note`. El motivo real de un rechazo de Telegram queda en los registros de Cloudflare.
- **Peso:** el aviso de archivo demasiado grande sale al elegirlo (200 MB en público, 19 MB en álbumes privados; las imágenes se recomprimen y no cuentan).
- **Privacidad y reglas:** botón en el pie con un resumen informativo (no es un documento legal) y aviso de reCAPTCHA. Desde el 2 de abril de 2026 Google pide que el aviso diga solo
  «This site is protected by reCAPTCHA» y que NO enlace su Política ni sus Términos. Si cambias lo que el sitio guarda o a qué servicios llama, actualiza ese resumen: una prueba lo vigila.
- **Traducciones:** la prueba ahora revisa todos los argumentos de los modales de confirmación.
- No hay cambios en las reglas de Firestore.

## Reportes y moderación
- Botón de bandera en publicaciones, comentarios y álbumes ajenos. Motivos: menores, ilegal, sexual, violencia, acoso, privacidad, derechos de autor, spam, otro.
- Un reporte por persona y contenido (el id del documento es `tipo_objeto_uid`). Los reportes **solo los lee el admin** (pestaña "Reportes", visible solo con sesión de admin).
- El panel pone primero los urgentes (menores e ilegal) y permite: ver, mandar a la papelera, eliminar álbum o comentario, resolver o descartar (cierra todos los reportes de ese contenido).
- **Contenido que muestra abuso sexual infantil:** quítalo del sitio, NO lo descargues ni lo reenvíes, y denúncialo a la Fiscalía General de la República / PNC (911), al portal de la IWF para El Salvador (report.iwf.org.uk/sv) o a NCMEC (report.cybertip.org).
- Álbumes privados: no se pueden reportar desde la página (el contenido está cifrado). Si recibes una denuncia creíble, bórralo desde la consola de Firebase (documento `albumes/<id>`).
- Reglas nuevas: `backend/reglas-nuevas-reportes.txt`.

## Aviso legal pendiente
Por decisión del dueño, el sitio se publica **sin términos de uso ni política de privacidad** hasta consultar a un abogado. Eso tiene riesgos: la ley salvadoreña de datos personales
(Decreto N.º 144, 2024) espera un aviso de privacidad de quien trata datos, y sin términos las reglas de contenido y la moderación quedan menos respaldadas.
Los borradores ya hechos (con pruebas contra el código) están en `PollitaF-con-legal-borrador.zip`, **fuera de este proyecto a propósito**:
cualquier archivo del repositorio queda público en GitHub Pages. Llévaselos al abogado y, cuando los apruebe, se vuelven a añadir.

## Álbumes públicos
Pestaña "Álbumes públicos": colecciones con título (p. ej. «Mis vacaciones») a las que se suben fotos y videos para todos.
- **Cualquiera crea un álbum; solo su creador (o el admin) puede subirle cosas, editarlo o borrarlo.** Los demás lo ven, reaccionan y comentan.
- Las fotos de un álbum son publicaciones normales con un campo `album`: conservan reacciones, comentarios, papelera, lightbox y enlaces.
  Se muestran dentro de su álbum y **no** en la galería general. Enlace directo: `#a/<id>` (álbum) o `#p/<id>` (una foto, abre su álbum).
- Borrar un álbum manda sus archivos a la papelera (el admin puede restaurarlos).
- Límite conocido: quien crea un álbum sin cuenta lo "posee" desde ese navegador; si borra los datos del sitio pierde el permiso de editarlo (el admin siempre puede).
- Reglas nuevas: `backend/reglas-nuevas-albumes-publicos.txt`.

## Pruebas
`cd tests && npm install && npm test`. Cada función nueva debe traer su prueba. No cubren las reglas de Firestore (se prueban con el Emulator Suite).

## Novedades y comentarios
- **Novedades** (pestaña "Novedades"): versiones, próximas actualizaciones, eventos y avisos. Todos leen; **solo el admin** publica, edita, fija o borra
  (lo exige `firestore.rules` en el servidor: aunque alguien manipule la página, no puede escribir). Un puntito avisa de lo que no has leído.
- **Comentarios**: botón de burbuja en cada publicación de la galería (no en los álbumes privados). Hasta 280 caracteres, nombre opcional,
  mismo ritmo anti-spam que las subidas. Pueden borrar un comentario: su autor, el dueño de la publicación y el admin.
- Al añadir estas funciones hay que pegar dos bloques en las reglas de Firestore: están en `backend/reglas-nuevas-novedades-y-comentarios.txt`.
- **Las novedades también tienen reacciones con emoji y comentarios** (los mismos que la galería). Comentar: cualquiera; borrar un comentario de una novedad: su autor o el admin. Reglas: `backend/reglas-nuevas-novedades-interaccion.txt`.

## Idiomas
Los textos están escritos en español en el código y `tx('texto')` devuelve su traducción. El diccionario está en `js/i18n.js`.
Para añadir otro idioma: copia el objeto `EN`, tradúcelo y añádelo a `DICCIONARIOS`.

## Probar en local
1. Abrir con *Live Server* de VS Code (`http://127.0.0.1:5500`).
2. App Check imprime un *debug token* en la consola: registrarlo en Firebase -> App Check -> Apps -> Administrar tokens de depuración.

## Publicar
`git add .` -> `git commit -m "mensaje"` -> `git push`. GitHub Pages: Settings -> Pages -> rama `main`, carpeta `/ (root)`.

## Al cambiar algo del backend
- `backend/worker.js`: copiarlo en Cloudflare (Edit code) y *Deploy*.
- `backend/firestore.rules`: copiarlo en Firebase (conservando tu UID de admin) y *Publicar*.
