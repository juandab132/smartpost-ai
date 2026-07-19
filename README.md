# SmartPost AI — backend de IA (separado)

Servicio independiente que genera publicaciones a partir de un prompt.
Está separado del backend principal para no hacerlo pesado.

## Contrato
`POST /generate`
- Recibe: `{ "prompt": "...", "network"?: "facebook"|"instagram", "tone"?: "..." }`
- Devuelve: `{ "content": "...", "hashtags": ["#.."], "suggestions": ["..."] }`

`GET /health` → `{ "status": "ok" }`

## Correr local
1. `npm install`
2. `cp .env.example .env` (opcional: pon una GROQ_API_KEY gratis para IA real)
3. `npm run dev`  → queda en http://localhost:8000

## Desplegar en Railway
1. Sube esta carpeta a un repo de GitHub (por sí sola).
2. En railway.app → New Project → Deploy from GitHub → elige el repo.
3. Railway detecta Node y corre `npm start` solo.
4. En Variables, agrega:
   - `AI_SHARED_SECRET` (la misma que pondrás en el backend principal)
   - `GROQ_API_KEY` (opcional, gratis en https://console.groq.com — da IA real)
5. Railway te da una URL pública (ej. `https://smartpost-ai.up.railway.app`).
   Esa URL va en el `.env` del backend principal como `AI_SERVICE_URL`.

## Cerebro
- Sin `GROQ_API_KEY`: genera con plantillas (gratis, sin modelo). Sirve para probar.
- Con `GROQ_API_KEY`: usa un modelo real (Llama 3 vía Groq, gratis y rápido).
- Si más adelante quieres tu propio modelo, solo cambia `src/brain.js`
  (respetando el mismo formato de salida) y el resto no se toca.
