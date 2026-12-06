# 🎞️ Pollita Feliz

Galería compartida de fotos y videos con estética de cuarto oscuro, más **álbumes privados cifrados**, **álbumes públicos**, **comentarios**, **novedades del sitio** y **español / inglés**.
Sitio estático (HTML + CSS + JS, sin compilar).

## Estructura

```
PollitaF/
├── index.html            Página única: portada, galería, álbumes privados, modales y lightbox
├── 404.html              Página de error con la misma estética (sirve en cualquier ruta)
├── manifest.webmanifest  Datos para instalar el sitio como app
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
