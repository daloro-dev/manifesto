# Manifesto

Visualizador de música para proyector: genera collages (arte, fotos, dibujos, citas, poemas, palabras) a partir de la letra de la canción que suena en Spotify.

## Requisitos
- Node 18 o superior (sin dependencias que instalar).
- Una cuenta de Spotify y una app en https://developer.spotify.com/dashboard (el modo desarrollo puede exigir que el dueño de la app tenga Premium).

## Configuración de Spotify (una vez)
1. En el dashboard crea una app. Agrega este **Redirect URI** exacto: `http://127.0.0.1:8888/callback`
2. Copia `config.example.json` a `config.json` y pega tu **Client ID**.
3. `node server.js`
4. Abre `http://127.0.0.1:8888/control.html` y pulsa **Conectar Spotify** (solo la primera vez).

## Uso
- **Proyector**: `http://127.0.0.1:8888/` en el navegador que sale al proyector. `F` o doble clic = pantalla completa, `R` = regenerar.
- **Control**: `http://127.0.0.1:8888/control.html` (también desde el celular, en `http://IP-DE-TU-COMPUTADORA:8888/control.html`).
- Pon música en Spotify desde cualquier dispositivo o playlist; Manifesto lee la canción en curso.
- Sin Spotify, para probar: `MOCK="Artista|Título|segundos" node server.js`

## Controles
- **Relevancia ↔ azar**: 0 = solo artista, título y palabras del pasaje actual; 100 = palabras al azar de toda la canción, mutadas por hash a conceptos visuales (la letra funciona como semilla). Semilla fija = collages reproducibles.
- **Mood** (paquetes de filtro, tipografía, paleta, overlays y movimiento): Clásico, Edgy, Pop, Princess, Noir, Vaporwave, Psicodélico, Vintage, Galería. "Sorpréndeme" combina mood y efecto al azar.
- **Efecto**: Collage, Cuadrícula, Polaroids, Caleidoscopio (sectores ajustables), Vórtice, Túnel y Fotomosaico. Movimiento: calmo, pulso, glitch, vaivén.
- **Cuándo cambia**: con los versos (letras sincronizadas, cada N versos) o cada N segundos.
- **Cobertura**: *Reutilizar imágenes %* recicla al azar lo descargado durante la sesión (la reserva crece sola con un recolector en segundo plano); *Lluvia de palabras y citas* hace flotar palabras de la letra (según la relevancia) y citas o versos de la reserva sobre el collage. *Piezas* llega hasta 40.
- Mezcla de contenido, piezas, traslape, giro, separación, filtro, créditos.

## Fotomosaico (foto semilla)
1. En el panel de control, sección *Fotomosaico*, pulsa **Subir foto** (png, jpg, webp o gif, hasta 15 MB). Se activa el efecto Fotomosaico.
2. Mientras suena la música, Manifesto recolecta imágenes (las del collage más un recolector en segundo plano) y de cada una corta ~25 recortes con su color medio. Cada recorte se coloca en la celda de la foto cuyo color mejor encaja; con el tiempo reemplaza piezas por otras que encajan mejor y la tolerancia de color se relaja para que el mosaico termine de llenarse.
3. Ajustes: columnas (detalle), piezas por segundo, fidelidad de color (tinte de la foto sobre cada pieza), foto fantasma, tolerancia, segundos que se ve el collage antes de dar paso al mosaico (0 = solo mosaico), ajuste completa o llenar pantalla. *Reiniciar mosaico* lo vacía y lo vuelve a armar con lo ya recolectado.
- El avance se muestra en la esquina (porcentaje e imágenes usadas). El mosaico vive en el navegador del proyector: si recargas esa página, vuelve a empezar.
- Cuantas más canciones y más variedad de imágenes, mejor se parece. Con pocas imágenes, sube la tolerancia o baja las columnas.

## Arranque
Al abrir el proyector aparece el splash "Manifesto · Manifestando…" hasta que está listo el primer collage (mínimo unos segundos).

## Mis fotos (Google Photos)
Desde marzo de 2025 Google no permite que una app recorra toda tu biblioteca; solo ofrece la **Picker API**: tú eliges fotos o álbumes en una ventana de Google y la app recibe esa selección. Manifesto las descarga a `photos-cache/` (reducidas a ~1000 px), así que siguen disponibles aunque cierres sesión y no dependen de URLs que caducan a los 60 minutos.

Configuración (una vez):
1. En https://console.cloud.google.com crea un proyecto y habilita **Google Photos Picker API**.
2. *APIs y servicios → Pantalla de consentimiento*: tipo Externo, modo Pruebas, agrega tu correo como usuario de prueba.
3. *Credenciales → Crear credenciales → ID de cliente de OAuth → Aplicación web*. En **URI de redireccionamiento autorizados** agrega `http://127.0.0.1:8888/gcallback`.
4. Pon `googleClientId` y `googleClientSecret` en `config.json` y reinicia el servidor.
5. En el panel de control, sección *Mis fotos*: **Conectar Google**, luego **Elegir fotos…**. Puedes repetir para agregar más. *Solo mis fotos* deja el collage solo con ellas; el slider *Mis fotos (Google)* mezcla un porcentaje. También alimentan el Fotomosaico.
- En modo Pruebas el permiso de Google caduca a los 7 días y hay que reconectar.
- Las fotos van con tu cuenta personal a una app propia: no se suben a ningún otro servidor, salvo que expongas el puerto 8888 en tu red.

## Fuentes
Letras: LRCLIB. Imágenes: The Met y Art Institute of Chicago (dominio público), Wikimedia Commons. Citas: Wikiquote. Poemas: PoetryDB (inglés) y Wikisource. Cada pieza muestra su crédito.

## Limitaciones conocidas
- Met y AIC indexan en inglés; con letras en español se usa Commons primero (resultados más variados, menos curados).
- Poemas en español vienen de Wikisource y a veces no hay resultado; entonces aparece una palabra tipográfica.
- Si una canción no tiene letra en LRCLIB, se siembra con título y artista.
- Wikimedia limita peticiones: Manifesto las espacia, guarda resultados en memoria y, si recibe un 429, deja de consultar Wikimedia 20 s y usa Met/AIC mientras tanto.

## Android (app independiente, PWA)

La carpeta `public/` funciona también **sin el servidor Node**: `standalone.js` hace dentro del navegador lo que hace `server.js` (Spotify, letras, fuentes de imágenes, fotomosaico, Google Photos). Se activa solo cuando la página se abre por `https://` (o con `?standalone=1`).

1. Publica la carpeta `public/` en cualquier hosting estático con HTTPS (GitHub Pages, Netlify, Cloudflare Pages…). No lleva secretos: tus claves quedan en el almacenamiento del navegador del teléfono.
2. En el Android abre `https://tu-sitio/control.html` en Chrome → menú ⋮ → **Instalar app** (o *Agregar a pantalla principal*). El proyector es `index.html`; se abre en pantalla completa y mantiene la pantalla encendida. Toca la pantalla para ver el engranaje ⚙ hacia el panel.
3. Abre el **Asistente de conexión**. Spotify: agrega como Redirect URI el que muestra el asistente (`https://tu-sitio/control.html`). Google: agrega ese mismo URI y el origen que muestra en tu cliente OAuth (no se usa secreto).
4. Para proyectar: cast/HDMI/USB‑C desde el teléfono o tableta.

Diferencias con la versión de la Mac: el acceso a Google Photos dura 1 hora (elige las fotos justo después de conectar; luego quedan guardadas en el teléfono), y las fotos/foto semilla se guardan en el navegador (IndexedDB), no en carpetas.
