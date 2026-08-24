/**
 * gemini.js — cliente mínimo de la API de Google Gemini (REST, sin SDK).
 *
 * Dos capacidades:
 *   · texto   → geminiText()   con `GEMINI_TEXT_MODEL`  (por defecto gemini-3.7-flash)
 *   · imagen  → geminiImage()  con `GEMINI_IMAGE_MODEL` (por defecto gemini-3.1-flash-image)
 *
 * Se usa `fetch` nativo (Node 18+) para no añadir dependencias.
 * La clave viaja en la cabecera `x-goog-api-key`, nunca en la URL.
 */

/** Base de la API. Se puede sobrescribir (útil para pruebas o un proxy). */
const API_BASE =
  process.env.GEMINI_API_BASE?.replace(/\/$/, '') ||
  'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Modelos por defecto.
 *
 * ⚠️ Google RETIRA modelos. La familia 2.5 (`gemini-2.5-flash` y el Nano Banana
 * original `gemini-2.5-flash-image`) devuelve 404 en proyectos creados
 * recientemente: "no longer available to new users". Y sigue APARECIENDO en el
 * listado de /v1beta/models, así que ese listado no sirve como prueba: hay que
 * llamar al modelo de verdad.
 *
 * Estos dos están comprobados contra la API real (agosto de 2026):
 *   · gemini-3.7-flash        → texto, HTTP 200.
 *   · gemini-3.1-flash-image  → "Nano Banana 2", devuelve la imagen en
 *                               `inlineData` con este mismo formato de petición.
 *
 * Si algún día vuelve a fallar con 404, no hay que tocar código: se cambian las
 * variables GEMINI_TEXT_MODEL / GEMINI_IMAGE_MODEL. Para texto también sirve el
 * alias `gemini-flash-latest`, que sigue siempre al último Flash y nunca se
 * retira, a cambio de que el modelo pueda cambiar debajo sin avisar.
 */
export const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-3.7-flash';
export const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';

/**
 * Relevos de TEXTO.
 *
 * ⚠️ Los modelos recién salidos se saturan: `gemini-3.7-flash` devolvió
 * 503 "This model is currently experiencing high demand" en pleno uso normal.
 * No es un error nuestro y no se arregla reintentando el mismo modelo si la
 * congestión dura minutos.
 *
 * Así que si el principal no está disponible, se pasa al siguiente. Todos
 * comprobados contra la API real. Se puede cambiar la lista sin tocar código
 * con GEMINI_TEXT_FALLBACKS="modelo1,modelo2".
 */
const TEXT_FALLBACKS = (
  process.env.GEMINI_TEXT_FALLBACKS || 'gemini-3.6-flash,gemini-3.5-flash,gemini-flash-latest'
)
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

/**
 * Modelos "en reposo": los que acaban de responder que están saturados.
 *
 * Sin esto, con el modelo principal congestionado CADA petición malgastaría un
 * viaje a Google para recibir el mismo 503 antes de pasar al relevo. Se aparta
 * un minuto y se sigue por el siguiente; pasado ese rato se vuelve a intentar,
 * porque la saturación es pasajera y no queremos quedarnos en el relevo para
 * siempre.
 */
const COOLDOWN_MS = 60_000;
const cooldown = new Map();

function enReposo(model) {
  const hasta = cooldown.get(model);
  if (!hasta) return false;
  if (Date.now() >= hasta) {
    cooldown.delete(model);
    return false;
  }
  return true;
}

/** Cadena completa de modelos de texto, sin repetidos y sin los que están en reposo. */
function textModelChain() {
  const todos = [...new Set([TEXT_MODEL, ...TEXT_FALLBACKS])];
  const libres = todos.filter((m) => !enReposo(m));
  // Si TODOS están en reposo, se prueba igual: mejor intentarlo que no responder.
  return libres.length ? libres : todos;
}

/** Códigos que significan "ahora no, prueba otra cosa" (no es culpa de la petición). */
const TRANSIENT = new Set([429, 500, 502, 503, 504]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
 *   · `AIza…` — clave clásica de API.
 *   · `AQ.…`  — "Authentication Key", el formato nuevo de AI Studio.
 *
 * LAS DOS van en la cabecera `x-goog-api-key`. Comprobado contra la API real
 * con una clave `AQ.`: con `x-goog-api-key` autentica bien, y con
 * `Authorization: Bearer` devuelve 401 API_KEY_SERVICE_BLOCKED, porque Bearer
 * espera un token OAuth 2, no una clave de API.
 *
 * Se mantiene Bearer como segundo intento por si alguna cuenta se comporta
 * distinto, pero el orden correcto es este. Solo se reintenta ante un fallo de
 * credencial (401/403), y el modo que funciona se recuerda.
 */
function authHeaderVariants() {
  const key = process.env.GEMINI_API_KEY;
  const apiKey = { 'x-goog-api-key': key };
  const bearer = { Authorization: `Bearer ${key}` };
  return [apiKey, bearer];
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
    lastError.status = res.status;
    lastError.transient = TRANSIENT.has(res.status);

    // Solo tiene sentido reintentar con OTRA credencial si el problema es de
    // credencial. Lo transitorio (saturación) lo gestiona quien nos llama.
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
 * @param {number}  [opts.timeoutMs]  Espera POR MODELO (no total).
 * @param {number}  [opts.maxRelays]  Cuántos modelos probar como máximo.
 * @param {number}  [opts.maxTokens]  Tope de salida (acota cuánto puede tardar).
 * @returns {Promise<string>} El texto devuelto por el modelo.
 */
export async function geminiText({
  system,
  user,
  json = false,
  temperature = 0.8,
  timeoutMs = 30_000,
  maxRelays,
  maxTokens,
}) {
  if (!hasGemini()) throw new Error('GEMINI_API_KEY no configurada');

  const body = {
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      temperature,
      ...(json ? { responseMimeType: 'application/json' } : {}),
      ...(maxTokens ? { maxOutputTokens: maxTokens } : {}),
    },
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
  };

  /**
   * Se recorre la cadena de modelos. Ante un fallo TRANSITORIO (saturación,
   * 5xx, límite de peticiones) se prueba el siguiente en lugar de rendirse:
   * antes, un 503 puntual de Google tiraba la petición entera y el usuario
   * recibía un texto de plantilla creyendo que se lo había escrito la IA.
   *
   * Un error que NO es transitorio (petición mal formada, clave inválida) se
   * lanza tal cual: probar otro modelo daría exactamente el mismo fallo.
   */
  /**
   * ⚠️ `maxRelays` acota la cadena a propósito.
   *
   * Sin tope, la cadena entera son 4 modelos × 30 s = hasta 120 s. Quien nos
   * llama (el backend de SmartPost) corta mucho antes, así que el usuario veía
   * "La IA tardó demasiado" mientras aquí seguíamos probando modelos para una
   * respuesta que ya nadie iba a recoger. Cada llamador fija el tope que cabe
   * en SU presupuesto de tiempo.
   */
  const chain = textModelChain().slice(0, Math.max(1, maxRelays ?? Infinity));
  let lastError = null;

  for (let i = 0; i < chain.length; i++) {
    const model = chain[i];
    try {
      const data = await callGemini(model, body, timeoutMs);
      const parts = data?.candidates?.[0]?.content?.parts ?? [];
      const text = parts.map((p) => p.text ?? '').join('').trim();
      if (!text) throw new Error(`Gemini (${model}) devolvió una respuesta vacía`);
      if (i > 0) console.warn(`[gemini] texto resuelto con el relevo "${model}"`);
      return text;
    } catch (err) {
      lastError = err;
      const recuperable = err.transient || err.status === 404;
      if (!recuperable || i === chain.length - 1) throw err;
      if (err.transient) cooldown.set(model, Date.now() + COOLDOWN_MS);
      console.warn(
        `[gemini] "${model}" no disponible (${err.status ?? '?'}); probando "${chain[i + 1]}"…`,
      );
      await sleep(300);
    }
  }
  throw lastError ?? new Error('Gemini no respondió');
}

/** Igual que geminiText pero parseando el JSON (tolerante a ```json ... ```). */
export async function geminiJson({
  system,
  user,
  temperature = 0.8,
  timeoutMs,
  maxRelays,
  maxTokens,
}) {
  const raw = await geminiText({
    system,
    user,
    json: true,
    temperature,
    timeoutMs,
    maxRelays,
    maxTokens,
  });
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

  /**
   * En imagen NO se cambia de modelo: cada uno cuesta un precio distinto y
   * saltar a "Nano Banana Pro" por una saturación pasajera le encarecería la
   * factura al dueño sin que nadie lo haya pedido. Se reintenta el mismo, que
   * es lo que suele bastar: una petición fallida no se cobra.
   *
   * La generación de imagen es más lenta que el texto: damos más margen.
   */
  /**
   * DOS intentos, no tres, y 70 s cada uno.
   *
   * ⚠️ Los tiempos de espera tienen que estar ESCALONADOS de dentro hacia
   * fuera, o el de fuera corta mientras el de dentro sigue trabajando —y
   * cobrando—. Medido en real: una imagen tarda ~50 s. La cadena queda así:
   *
   *   Gemini 70 s × 2 intentos ≈ 141 s  <  backend 150 s  <  navegador 170 s
   *
   * Con tres intentos de 90 s el peor caso eran 270 s: el backend cortaba a los
   * 95 s, el usuario no veía nada y el cupo se le gastaba igual.
   */
  let data = null;
  for (let intento = 1; intento <= 2; intento++) {
    try {
      data = await callGemini(IMAGE_MODEL, body, 70_000);
      break;
    } catch (err) {
      if (!err.transient || intento === 2) throw err;
      console.warn(`[gemini] imagen: ${IMAGE_MODEL} saturado (${err.status}); reintento 2/2…`);
      await sleep(1200);
    }
  }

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
