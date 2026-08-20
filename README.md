# SmartPost AI — backend de IA (separado)

Servicio independiente que genera **texto, hashtags e imágenes** para SmartPost.
Está separado del backend principal para no hacerlo pesado y para que la clave de
Google viva en un solo sitio.

**Motor principal: Google Gemini.** Texto con `gemini-2.5-flash` e imágenes con
`gemini-2.5-flash-image` (el modelo conocido como *Nano Banana*).

## Cómo elige el motor

| | Con `GEMINI_API_KEY` | Solo con `GROQ_API_KEY` | Sin ninguna clave |
|---|---|---|---|
| Texto / copys | Gemini | Groq (Llama) | Plantillas de ejemplo |
| Hashtags | Gemini | Groq | Derivados del contenido |
| Imágenes | **Gemini** (base64) | Pollinations (URL) | Pollinations (URL) |

Groq es solo un respaldo de texto: si Gemini falla o se queda sin cuota, los
copys siguen saliendo. Las imágenes solo son de calidad con Gemini.

## Contrato de la API

Todas las rutas aceptan la cabecera `x-ai-key: <AI_SHARED_SECRET>`.

| Ruta | Recibe | Devuelve |
|---|---|---|
| `GET /health` | — | `{ status, text, image, ready }` |
| `GET /status` | — | `{ text, image, ready }` |
| `POST /generate` | `{ prompt, network?, tone?, variants? }` | `{ content, variants, hashtags, suggestions }` |
| `POST /hashtags` | `{ content, network?, sector?, brand?, postType?, exclude? }` | `{ hashtags }` |
| `POST /translate-prompt` | `{ prompt, style? }` | `{ prompt }` (en inglés) |
| `POST /generate-image` | `{ prompt, aspect?, style?, seed?, translate? }` | `{ imageBase64, mimeType, prompt }` o `{ imageUrl, prompt }` |
| `POST /agent` | `{ message, history?, tools? }` | `{ reply, action? }` |

### Sobre las imágenes

Gemini **no devuelve una URL**: devuelve el binario en base64. Por eso
`/generate-image` responde `imageBase64` + `mimeType`, y el backend principal de
SmartPost lo sube a Cloudflare R2 para obtener una URL permanente. Si no hay
`GEMINI_API_KEY`, se responde `imageUrl` de Pollinations y el backend la usa tal cual.

`aspect` acepta `square` | `portrait` | `landscape` | `story`, y se traduce a la
relación que entiende Gemini (`1:1`, `4:5`, `16:9`, `9:16`).

## Correr en local

```bash
npm install
cp .env.example .env      # pon tu GEMINI_API_KEY
npm run dev               # http://localhost:8000
```

Prueba rápida:

```bash
curl -s localhost:8000/health
curl -s localhost:8000/generate-image \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"una taza de café en una mesa de madera","aspect":"portrait","translate":true}' \
  | head -c 300
```

## Desplegar en Railway

1. Sube esta carpeta a un repo de GitHub (por sí sola).
2. Railway → New Project → Deploy from GitHub → elige el repo.
3. En **Variables** agrega:
   - `GEMINI_API_KEY` — la clave de https://aistudio.google.com/apikey
   - `AI_SHARED_SECRET` — la misma que pondrás en el backend principal
   - *(opcional)* `GROQ_API_KEY` como respaldo de texto
4. Railway te da una URL pública (ej. `https://smartpost-ai.up.railway.app`).
   Esa URL va en las variables del **backend principal** como `AI_SERVICE_URL`.

## Coste

Gemini cobra por imagen (~USD 0.039 por imagen con `gemini-2.5-flash-image`) y
por tokens en el texto. El nivel gratuito de AI Studio alcanza de sobra para
probar. Si quieres bajar el gasto, genera 2 imágenes por lote en vez de 3.

## Cambiar de modelo

No hace falta tocar código: `GEMINI_TEXT_MODEL` y `GEMINI_IMAGE_MODEL` son
variables de entorno. Si mañana sale un modelo mejor, cambias la variable en
Railway y listo. Si quieres otro proveedor distinto, solo se toca `src/brain.js`
respetando el mismo formato de salida.
