/**
 * gemini.js — cliente mínimo de la API de Google Gemini (REST, sin SDK).
 *
 * Dos capacidades:
 *   · texto   → geminiText()   con `GEMINI_TEXT_MODEL`  (por defecto gemini-2.5-flash)
 *   · imagen  → geminiImage()  con `GEMINI_IMAGE_MODEL` (por defecto gemini-2.5-flash-image)
 *
 * Se usa `fetch` nativo (Node 18+) para no añadir dependencias.
 * La clave viaja en la cabecera `x-goog-api-key`, nunca en la URL.
 */

/** Base de la API. Se puede sobrescribir (útil para pruebas o un proxy). */
const API_BASE =
  process.env.GEMINI_API_BASE?.replace(/\/$/, '') ||
  'https://generativelanguage.googleapis.com/v1beta/models';

export const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-2.5-flash';
export const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';

/** ¿Hay clave de Gemini configurada? */
export function hasGemini() {
  return Boolean(process.env.GEMINI_API_KEY);
}

/** Aborta la petición si el modelo tarda demasiado (evita colgar la API). */
function withTimeout(ms) {
  return AbortSignal.timeout(ms);
}

/**
 * Google tiene DOS formatos de clave y no se autentican igual:
 *
 *   · `AIza…` — clave clásica, va en la cabecera `x-goog-api-key`.
 *   · `AQ.…`  — "Authentication Key", el formato nuevo de AI Studio. Con la
 *     cabecera clásica varias cuentas reciben 401 ACCESS_TOKEN_TYPE_UNSUPPORTED;
 *     se comporta como un token y funciona con `Authorization: Bearer`.
 *
 * En vez de obligar a elegir, probamos el orden más probable según el prefijo y,
 * si el fallo es de autenticación, reintentamos con el otro. El modo que
 * funciona se recuerda para no gastar dos peticiones cada vez.
 */
function authHeaderVariants() {
  const key = process.env.GEMINI_API_KEY;
  const bearer = { Authorization: `Bearer ${key}` };
  const apiKey = { 'x-goog-api-key': key };
  // Las claves nuevas (AQ.) suelen querer Bearer; las clásicas, x-goog-api-key.
  return key?.startsWith('AQ.') ? [bearer, apiKey] : [apiKey, bearer];
}

/** Modo de autenticación que ya sabemos que funciona (se fija tras el 1er éxito). */
let workingAuth = null;

async function callGemini(model, body, timeoutMs) {
  const variants = workingAuth ? [workingAuth] : authHeaderVariants();
  let lastError = null;

  for (const auth of variants) {
    const res = await fetch(`${API_BASE}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify(body),
      signal: withTimeout(timeoutMs),
    });

    if (res.ok) {
      workingAuth = auth; // recordamos el que sirvió
      return res.json();
    }

    const detail = await res.text().catch(() => '');
    lastError = new Error(`Gemini HTTP ${res.status} (${model}): ${detail.slice(0, 300)}`);

    // Solo tiene sentido reintentar si el problema es de credencial.
    if (res.status !== 401 && res.status !== 403) throw lastError;
    console.warn(
      `[gemini] auth ${Object.keys(auth)[0]} rechazada (${res.status}); probando la otra…`,
    );
  }

  throw lastError ?? new Error('Gemini no respondió');
}

/**
 * Genera TEXTO con Gemini.
 * @param {object}  opts
 * @param {string}  opts.system       Instrucción de sistema (rol / reglas).
 * @param {string}  opts.user         Mensaje del usuario.
 * @param {boolean} [opts.json]       true → fuerza respuesta JSON válida.
 * @param {number}  [opts.temperature]
 * @returns {Promise<string>} El texto devuelto por el modelo.
 */
export async function geminiText({ system, user, json = false, temperature = 0.8 }) {
  if (!hasGemini()) throw new Error('GEMINI_API_KEY no configurada');

  const body = {
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      temperature,
      ...(json ? { responseMimeType: 'application/json' } : {}),
    },
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
  };

  const data = await callGemini(TEXT_MODEL, body, 30_000);
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((p) => p.text ?? '').join('').trim();
  if (!text) throw new Error('Gemini devolvió una respuesta de texto vacía');
  return text;
}

/** Igual que geminiText pero parseando el JSON (tolerante a ```json ... ```). */
export async function geminiJson({ system, user, temperature = 0.8 }) {
  const raw = await geminiText({ system, user, json: true, temperature });
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error('Gemini no devolvió JSON válido');
  }
}

/**
 * Relación de aspecto de SmartPost → la que entiende Gemini.
 * (Gemini admite 21:9, 16:9, 4:3, 3:2, 1:1, 9:16, 3:4, 2:3, 5:4, 4:5.)
 */
export function toAspectRatio(aspect) {
  if (aspect === 'portrait') return '4:5'; // vertical de feed (Instagram)
  if (aspect === 'story') return '9:16';
  if (aspect === 'landscape') return '16:9';
  return '1:1';
}

/**
 * Genera una IMAGEN con Gemini.
 * Devuelve el binario en base64 — Gemini NO devuelve una URL.
 *
 * @param {object} opts
 * @param {string} opts.prompt    Prompt final (preferiblemente en inglés).
 * @param {string} [opts.aspect]  'square' | 'portrait' | 'landscape' | 'story'.
 * @returns {Promise<{ imageBase64: string, mimeType: string }>}
 */
export async function geminiImage({ prompt, aspect }) {
  if (!hasGemini()) throw new Error('GEMINI_API_KEY no configurada');

  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: toAspectRatio(aspect) },
    },
  };

  // La generación de imagen es más lenta que el texto: damos más margen.
  const data = await callGemini(IMAGE_MODEL, body, 90_000);

  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const image = parts.find((p) => p.inlineData?.data || p.inline_data?.data);
  const inline = image?.inlineData ?? image?.inline_data;

  if (!inline?.data) {
    // Si el modelo se negó a generar, el motivo suele venir aquí.
    const reason = data?.candidates?.[0]?.finishReason ?? 'desconocido';
    const text = parts.map((p) => p.text ?? '').join(' ').trim();
    throw new Error(`Gemini no devolvió imagen (motivo: ${reason}) ${text}`.trim());
  }

  return { imageBase64: inline.data, mimeType: inline.mimeType ?? inline.mime_type ?? 'image/png' };
}
