# Pruebas

Comprueban la página **sin Internet ni Firebase**: cargan `index.html` y los scripts en un navegador simulado (jsdom) con una base de datos en memoria.

```
cd tests
npm install      # solo la primera vez (descarga jsdom)
npm test
```

| Archivo | Qué comprueba |
|---|---|
| `albumes-publicos.test.mjs` | crear, abrir, editar, eliminar álbumes; subir dentro de uno; enlaces `#a/` y `#p/`; permisos en la interfaz; inglés |
| `novedades-comentarios.test.mjs` | novedades (solo admin) y comentarios |
| `reportes.test.mjs` | botón de reportar, panel del admin (urgentes primero, acciones) y reglas de los reportes |
| `traducciones.test.mjs` | que TODO texto nuevo tenga traducción y no quede español visible en inglés |
| `harness.mjs` | el "navegador de mentira" que usan las demás |

**Qué NO comprueban:** las reglas de seguridad de Firestore (el servidor las aplica, no la página). Eso se prueba con el *Firebase Emulator Suite*.
Cada vez que añadas una función, añade su prueba aquí: así sabrás enseguida si algo se rompe.
