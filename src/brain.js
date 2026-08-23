/**
 * brain.js — el "cerebro" de SmartPost AI.
 *
 * Orden de preferencia:
 *   1. Gemini  (GEMINI_API_KEY) — texto E imágenes. Es el camino recomendado.
 *   2. Groq    (GROQ_API_KEY)   — solo texto, respaldo si Gemini falla.
 *   3. Plantillas / Pollinations — último recurso, sin ninguna clave.
 *
 * Contrato de salida (NO cambiar, el backend de SmartPost depende de él):
 *   generatePost()     → { content, hashtags, suggestions, variants? }
 *   suggestHashtags()  → { hashtags }
 *   translateImagePrompt() → string (prompt en inglés)
 *   generateImage()    → { imageBase64, mimeType, prompt } | { imageUrl, prompt }
 */

import { geminiImage, geminiJson, geminiText, hasGemini } from './gemini.js';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const hasGroq = () => Boolean(process.env.GROQ_API_KEY);

/** Qué motor está activo (para /health y /status). */
export function engineInfo() {
  return {
    text: hasGemini() ? 'gemini' : hasGroq() ? 'groq' : 'plantillas',
    image: hasGemini() ? 'gemini' : 'pollinations',
    ready: hasGemini() || hasGroq(),
  };
}

/* ========================================================================== */
/*  TEXTO — publicaciones                                                     */
/* ========================================================================== */

const NET_LABEL = { facebook: 'Facebook', instagram: 'Instagram' };
/** Límite de caracteres razonable por red (guía para el modelo). */
const NET_LIMIT = { facebook: 1200, instagram: 2200 };

export async function generatePost({ prompt, network, tone, variants = 1 }) {
  const net = NET_LABEL[network] ?? 'redes sociales';
  const limit = NET_LIMIT[network] ?? 1500;
  const n = Math.min(3, Math.max(1, Number(variants) || 1));

  const system =
    'Eres un experto en marketing de redes sociales que escribe copys en el MISMO idioma ' +
    'que el tema recibido (normalmente español). Respetas ESTRICTAMENTE el tema, los datos y ' +
    'las palabras clave del usuario: nunca inventas marcas, cifras, promociones ni enlaces. ' +
    'Respondes SIEMPRE con JSON válido, sin texto adicional ni bloques de código.';

  const user = [
    `Red social: ${net}. Máximo ${limit} caracteres por publicación.`,
    tone ? `Tono: ${tone}.` : '',
    `Tema o instrucción del usuario: """${String(prompt).slice(0, 4000)}"""`,
    '',
    'Devuelve un JSON con esta forma EXACTA:',
    '{',
    `  "content": "el texto de la publicación, listo para publicar, con emojis moderados",`,
    n > 1
      ? `  "variants": ["${n} versiones alternativas del mismo mensaje, con enfoques distintos"],`
      : '',
    '  "hashtags": ["#uno", "#dos"],',
    '  "suggestions": ["una recomendación breve y accionable para publicar mejor"]',
    '}',
    'No incluyas los hashtags dentro de "content": van solo en el array "hashtags".',
  ]
    .filter(Boolean)
    .join('\n');

  if (hasGemini()) {
    try {
      return normalizePost(await geminiJson({ system, user, temperature: 0.85 }), prompt);
    } catch (err) {
      console.error('[brain] Gemini falló:', err.message);
    }
  }
  if (hasGroq()) {
    try {
      return normalizePost(await groqJson(system, user), prompt);
    } catch (err) {
      console.error('[brain] Groq falló:', err.message);
    }
  }
  return generateWithTemplate({ prompt, network });
}

function normalizePost(parsed, fallbackPrompt) {
  const clean = (s) => String(s ?? '').replace(/^```[a-z]*\n?|```$/g, '').trim();
  return {
    content: clean(parsed.content) || `Publicación sobre ${fallbackPrompt}`,
    variants: Array.isArray(parsed.variants) ? parsed.variants.map(clean).filter(Boolean).slice(0, 3) : [],
    hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags.slice(0, 12) : [],
    suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 3) : [],
  };
}

async function groqJson(system, user) {
  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature: 0.8,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    // Antes esto solo decía "Groq HTTP 404" y no había forma de saber por qué.
    // El motivo real (modelo retirado, clave inválida…) viene en el cuerpo.
    const detalle = await res.text().catch(() => '');
    throw new Error(`Groq HTTP ${res.status}: ${detalle.slice(0, 250)}`);
  }
  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content ?? '{}';
  /**
   * Mismo blindaje que en el lado de Gemini.
   *
   * Los modelos de razonamiento (`gpt-oss`) devuelven el JSON en `content` y su
   * razonamiento aparte, así que normalmente viene limpio. Pero si algún día
   * llega envuelto en ```json, un JSON.parse a secas lanzaría, y el fallo se
   * tragaría entero: el usuario recibiría una plantilla creyendo que se la
   * escribió la IA. Se quitan las vallas y, si aún así falla, se rescata el
   * primer objeto que aparezca.
   */
  const limpio = String(raw).replace(/^```[a-z]*\n?|```$/g, '').trim();
  try {
    return JSON.parse(limpio);
  } catch {
    const m = limpio.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('Groq no devolvió JSON válido');
  }
}

function generateWithTemplate({ prompt, network }) {
  const topic = (prompt || 'tu marca').trim().replace(/\.$/, '');
  const cap = topic.charAt(0).toUpperCase() + topic.slice(1);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const words = topic.toLowerCase().split(/\s+/).filter((w) => w.length > 3).slice(0, 3);
  return {
    content: `${pick([
      `✨ ${cap}: esto es justo lo que estabas esperando.`,
      `🚀 Hablemos de ${topic}. Te contamos por qué importa.`,
      `📣 Novedad sobre ${topic} — no te lo pierdas.`,
    ])}\n\n${pick([
      '¿Qué opinas? Cuéntanos en los comentarios 👇',
      'Guarda este post para tenerlo a mano. 🔖',
      'Comparte con alguien a quien le sirva. 🙌',
    ])}`,
    variants: [],
    hashtags: ['#marketing', '#redessociales', ...words.map((w) => '#' + w.replace(/[^a-záéíóúñ0-9]/gi, ''))]
      .filter((h) => h.length > 1)
      .slice(0, 6),
    suggestions: [
      network === 'instagram'
        ? 'En Instagram, acompaña este texto con una imagen llamativa.'
        : 'Publica entre semana por la tarde para mayor alcance.',
    ],
  };
}

/* ========================================================================== */
/*  TEXTO — hashtags                                                          */
/* ========================================================================== */

/** Hashtags tan amplios que no aportan alcance útil: se descartan siempre. */
const BANNED = new Set([
  '#love', '#instagood', '#photooftheday', '#follow', '#followme', '#like4like',
  '#viral', '#fyp', '#parati', '#trending', '#instadaily', '#picoftheday',
  '#marketing', '#contenido', '#redessociales', '#socialmedia', '#post', '#smartpost',
]);

export async function suggestHashtags({ content, network, sector, brand, postType, exclude = [] }) {
  const net = NET_LABEL[network] ?? 'redes sociales';
  // Instagram premia la cantidad y el nicho; en Facebook 2-5 es lo recomendado.
  const max = network === 'facebook' ? 5 : 25;
  const min = network === 'facebook' ? 3 : 12;

  if (!hasGemini() && !hasGroq()) {
    return { hashtags: hashtagsFromContent({ content, sector, max, exclude }) };
  }

  const system =
    'Eres estratega de social media. Devuelves SIEMPRE JSON válido con una lista de hashtags. ' +
    'Cada hashtag debe poder justificarse con una palabra, entidad, lugar o concepto CONCRETO ' +
    'presente en el contenido o en el sector de la marca.';

  const user = [
    `Genera entre ${min} y ${max} hashtags para una publicación de ${net}.`,
    postType ? `Formato de la publicación: ${postType}.` : '',
    sector ? `Sector o nicho de la marca: ${sector}.` : '',
    brand ? `Marca: ${brand}.` : '',
    `Contenido de la publicación: """${String(content).slice(0, 1500)}"""`,
    '',
    'Reparto obligatorio: ~30% muy específicos (long tail, poco competidos),',
    '~50% de tamaño medio propios del sector, ~20% amplios.',
    `PROHIBIDO devolver genéricos vacíos como: ${[...BANNED].slice(0, 8).join(' ')}.`,
    exclude.length ? `No repitas estos (ya están puestos): ${exclude.join(' ')}.` : '',
    'Escribe los hashtags en el MISMO idioma del contenido.',
    'Devuelve JSON: {"hashtags": ["#uno", "#dos"]}',
  ]
    .filter(Boolean)
    .join('\n');

  let raw = [];
  try {
    const parsed = hasGemini()
      ? await geminiJson({ system, user, temperature: 0.7 })
      : await groqJson(system, user);
    raw = Array.isArray(parsed.hashtags) ? parsed.hashtags : [];
  } catch (err) {
    console.error('[brain] hashtags:', err.message);
    return { hashtags: hashtagsFromContent({ content, sector, max, exclude }) };
  }

  const excludeSet = new Set(exclude.map((h) => h.toLowerCase()));
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const tag = normalizeTag(item);
    if (!tag || tag.length < 4) continue;
    const key = tag.toLowerCase();
    if (BANNED.has(key) || excludeSet.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= max) break;
  }

  // Si el modelo se quedó corto, completamos desde el propio contenido.
  if (out.length < min) {
    for (const tag of hashtagsFromContent({ content, sector, max, exclude })) {
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
      if (out.length >= max) break;
    }
  }
  return { hashtags: out };
}

function normalizeTag(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const body = raw.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
  return body ? `#${body}` : '';
}

/**
 * Respaldo SIN IA: hashtags derivados del propio contenido (palabras más
 * frecuentes) y del sector. Mucho mejor que una lista fija.
 */
function hashtagsFromContent({ content, sector, max, exclude = [] }) {
  const STOP = new Set([
    'para', 'con', 'como', 'este', 'esta', 'esto', 'desde', 'sobre', 'porque', 'pero', 'todo',
    'toda', 'más', 'mas', 'muy', 'que', 'los', 'las', 'una', 'unos', 'unas', 'del', 'por',
    'the', 'and', 'your', 'you', 'for', 'with', 'this', 'that', 'from', 'have',
  ]);
  const text = String(content ?? '');
  const already = new Set((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.toLowerCase()));
  for (const h of exclude) already.add(h.toLowerCase());

  const freq = new Map();
  for (const w of text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []) {
    if (STOP.has(w)) continue;
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }

  const out = [];
  const push = (tag) => {
    const key = tag.toLowerCase();
    if (!tag || BANNED.has(key) || already.has(key) || out.includes(tag)) return;
    out.push(tag);
  };

  if (sector) {
    push(normalizeTag(sector.replace(/\s+/g, '')));
    for (const w of sector.toLowerCase().split(/\s+/)) if (w.length > 3) push(normalizeTag(w));
  }
  for (const [word] of [...freq.entries()].sort((a, b) => b[1] - a[1])) {
    push(normalizeTag(word));
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

/* ========================================================================== */
/*  IMAGEN                                                                    */
/* ========================================================================== */

/** Modificadores de estilo (en inglés: los modelos de imagen obedecen mejor). */
const STYLE = {
  photo: 'realistic professional photograph, natural lighting, shallow depth of field, high detail',
  illustration: 'clean modern vector illustration, flat design, bold vibrant colors',
  '3d': '3D render, soft studio lighting, subtle reflections, high detail',
  minimal: 'minimalist composition, generous negative space, simple and elegant',
  /**
   * Pieza de agencia: el formato que de verdad se publica en redes en
   * Latinoamérica. NO es una foto — es diseño gráfico: fondo plano, titular
   * grande por capas, un mockup de móvil o portátil, iconos de plataformas y
   * bloques de color de marca.
   *
   * Los otros cuatro estilos daban siempre una fotografía, y una foto de
   * archivo no se parece en nada a lo que publica una agencia.
   */
  promo: 'flat graphic design poster for social media, professional agency layout, ' +
    'solid or subtle gradient background, bold layered typography with clear hierarchy, ' +
    'geometric color blocks, smartphone mockup showing a simple growth chart, ' +
    'small social platform icon badges, generous margins, crisp vector edges, ' +
    'print-quality marketing graphic, absolutely not a photograph',
};

/**
 * ¿El usuario pide TEXTO dentro de la imagen?
 *
 * ⚠️ Esto importa mucho en una herramienta de marketing: media publicidad es
 * una imagen con una frase encima. Y el código hacía justo lo contrario —le
 * decía al traductor "never add text" y remataba cada prompt con "no text"—,
 * así que si pedías «una pieza que diga "estás invirtiendo en publicidad"»,
 * el sistema borraba activamente lo único que habías pedido.
 *
 * Nano Banana 2 escribe texto bastante bien, así que no hay razón para
 * prohibirlo: solo hay que dejar de estorbar cuando el usuario lo pide.
 */
function wantsText(prompt) {
  const p = String(prompt ?? '');
  const pide =
    /\b(que\s+diga|que\s+ponga|que\s+lea|con\s+el\s+texto|el\s+texto|texto\s+que|titular|t[ií]tulo|eslogan|slogan|frase|letras|palabras|that\s+says|with\s+the\s+text|caption)\b/i;
  // También cuenta una frase entrecomillada de cierta longitud.
  const entrecomillado = /["“”'‘’][^"“”'‘’]{5,}["“”'‘’]/;
  return pide.test(p) || entrecomillado.test(p);
}

/** ¿El usuario ya describió un estilo? Entonces no le imponemos otro encima. */
function userPickedStyle(prompt) {
  return /\b(foto|fotograf|ilustraci|dibujo|render|3d|minimalista|acuarela|anime|pixel|caricatura|photo|illustration|drawing|painting|sketch|watercolor|cartoon)/i.test(
    prompt,
  );
}

/**
 * Reescribe la idea del usuario en una descripción MEJOR, en su idioma.
 *
 * No es lo mismo que `translateImagePrompt`: aquélla produce el prompt técnico
 * en inglés que se le manda al modelo y el usuario nunca ve. Ésta devuelve una
 * descripción en ESPAÑOL, para enseñársela y que la lea, la edite o la
 * descarte antes de gastar una imagen de su cupo.
 *
 * La diferencia entre una imagen mediocre y una publicable casi siempre está
 * en el prompt, y el usuario no tiene por qué saber escribirlo: pide "un
 * anuncio para mi agencia" y le sale una oficina genérica y recargada. Esto
 * pone lo que le falta —encuadre, fondo, luz, dónde va el texto— sin que
 * tenga que aprender a hablarle a un modelo de imagen.
 */
export async function improveImagePrompt({ prompt }) {
  const original = String(prompt ?? '').trim();
  if (original.length < 3) throw new Error('Escribe primero una idea para la imagen');

  if (!hasGemini() && !hasGroq()) {
    // Sin modelo no inventamos: devolvemos la idea tal cual y avisamos.
    return { prompt: original, improved: false };
  }

  const system = [
    'Eres director de arte de una agencia de publicidad. Conviertes la idea suelta de un',
    'cliente en un BRIEF de imagen listo para un generador de IA.',
    '',
    'Escribe SIEMPRE en español. Sin markdown, sin viñetas, sin negritas, sin títulos',
    'inventados: texto corrido con saltos de línea, como el ejemplo de estructura.',
    '',
    'ESTRUCTURA (omite lo que no aplique):',
    '1) Una frase inicial: qué pieza es, para quién, formato y estética general.',
    '2) La paleta de color concreta.',
    '3) Si el cliente quiere una frase en la imagen, escribe en una línea aparte',
    '   TEXTO PRINCIPAL, EXACTAMENTE: y debajo la frase entre comillas, LITERAL y en',
    '   español, sin cambiar ni una palabra. Añade qué parte destacar y en qué color.',
    '4) El elemento visual principal: sujeto, dónde va, qué hace, ambiente y luz.',
    '5) Elementos secundarios solo si suman (paneles, cifras, iconos), cada uno con su',
    '   texto entre comillas.',
    '6) Marca: si el cliente la nombró, dónde colocarla y que se deje espacio libre',
    '   para el logo real. NUNCA inventes marcas que el cliente no haya nombrado.',
    '7) Dirección de arte: tipografía, composición, jerarquía, contraste, iluminación.',
    '8) Cierra recordando que se respeten los textos EXACTAMENTE, sin inventar texto',
    '   adicional ni faltas de ortografía.',
    '',
    'AJUSTA EL TAMAÑO A LA IDEA. Una pieza publicitaria pide un brief completo de 150 a',
    '250 palabras. Una idea simple ("un café sobre una mesa") pide 40 a 60 palabras y',
    'solo los puntos 1, 4 y 7: no le montes una campaña a quien pidió una foto.',
    '',
    'REGLAS QUE NO SE ROMPEN:',
    '· Fondo simple y espacio libre: la pieza se ve en un móvil y un fondo recargado la',
    '  arruina.',
    '· Cuanto menos texto suelto, mejor: los bloques pequeños salen deformes. Prioriza un',
    '  titular potente sobre diez textos pequeños.',
    '· No añadas explicaciones ni comentarios: responde solo con el brief.',
  ].join('\n');

  const user = `Idea del cliente: "${original}"\n\nEscribe la descripción mejorada.`;

  try {
    const raw = hasGemini()
      ? await geminiText({ system, user, temperature: 0.7 })
      : await groqText(system, user);
    // Se conservan los saltos de línea: el brief tiene estructura y aplastarlo
    // en un párrafo lo vuelve ilegible (y el modelo de imagen lo lee peor).
    const limpio = String(raw)
      .replace(/^```[a-z]*\n?|```$/g, '')
      .split('\n')
      .map((l) => l.replace(/^[*\-\s]+/, '').trimEnd())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (limpio.length < 20) throw new Error('sugerencia demasiado corta');
    return { prompt: limpio, improved: true };
  } catch (err) {
    console.error('[brain] improveImagePrompt:', err.message);
    return { prompt: original, improved: false };
  }
}

/**
 * Traduce y enriquece la idea del usuario a un prompt de imagen EN INGLÉS.
 *
 * IMPORTANTE: usa una instrucción DEDICADA de traducción, nunca el redactor de
 * publicaciones — así el prompt no se contamina con texto de copy ni emojis.
 */
export async function translateImagePrompt({ prompt, style }) {
  const original = String(prompt ?? '').trim();
  if (original.length < 2) return original;

  let subject = original;

  /**
   * Un brief detallado NO se traduce: se manda tal cual.
   *
   * La traducción existe para enriquecer ideas sueltas ("un café en una mesa").
   * Cuando el usuario ya escribió un brief con textos exactos, colores y
   * composición, comprimirlo a una línea en inglés destruye justo lo que lo
   * hacía bueno — y traduce al inglés las frases que deben salir EN ESPAÑOL
   * dentro de la imagen. Gemini entiende español perfectamente.
   *
   * Antes esto funcionaba de casualidad: el filtro `looksBad` descartaba la
   * traducción por pasar de 60 palabras y caía al original. Mejor decidirlo a
   * propósito que depender de que un filtro falle a nuestro favor.
   */
  const yaEsBrief = original.length > 300 || original.split(/\s+/).length > 45;

  if (!yaEsBrief && (hasGemini() || hasGroq())) {
    const conTexto = wantsText(original);
    const system = conTexto
      ? // El usuario QUIERE texto en la imagen: hay que conservarlo palabra por
        // palabra y en su idioma, o el modelo lo traduce o se lo inventa.
        //
        // ⚠️ Y hay que acotarlo a ESE texto y nada más. Al permitir texto sin
        // más, el modelo lo repartía por toda la escena —carteles, la pantalla
        // del portátil, una libreta— y todo eso sale deforme y con faltas: es
        // el artefacto más reconocible de una imagen generada. Un anuncio con
        // letras inventadas de fondo no se puede publicar.
        'You translate a short idea (usually in Spanish) into ONE vivid ENGLISH prompt for an ' +
        'AI image generator, for a social media advertisement. ' +
        'The user WANTS one headline rendered inside the image: keep that exact wording ' +
        'VERBATIM and in its ORIGINAL language (never translate the phrase itself), wrapped in ' +
        'double quotes. ' +
        'State clearly that this headline is the ONLY text anywhere in the image, and that there ' +
        'must be no other lettering of any kind: no signage, no logos, no screen or monitor text, ' +
        'no handwriting, no notebooks with writing, no labels, no captions. ' +
        'Compose for advertising: one clear subject, a simple uncluttered background with shallow ' +
        'depth of field, and generous empty space where the headline sits so it stays readable. ' +
        'Describe the scene, the composition and the lighting. ' +
        'Reply with the prompt ONLY: one line, no explanations, no markdown.'
      : 'You translate a short idea (usually in Spanish) into ONE vivid ENGLISH prompt for an ' +
        'AI image generator. Describe the subject, the scene, the composition and the lighting. ' +
        'Never add text, letters, logos or watermarks to the description. ' +
        'Reply with the prompt ONLY: one line, no quotes, no explanations, no markdown.';
    const user = `Idea: "${original}"\nWrite the English image prompt.`;
    try {
      const raw = hasGemini()
        ? await geminiText({ system, user, temperature: 0.6 })
        : await groqText(system, user);
      const line = raw.split('\n').map((s) => s.trim()).filter(Boolean)[0] ?? '';
      // Con texto pedido, NO se recortan las comillas: son las que delimitan la
      // frase que debe aparecer en la imagen.
      const cleaned = conTexto
        ? line.replace(/^[`*\-\s]+|[`*\s]+$/g, '').trim()
        : line.replace(/^["'`*\-\s]+|["'`*\s]+$/g, '').trim();
      // Descarta respuestas que claramente no son un prompt (emojis, hashtags, listas).
      const looksBad = /[#\p{Extended_Pictographic}]/u.test(cleaned) || cleaned.split(/\s+/).length > 60;
      if (cleaned.length >= 5 && !looksBad) subject = cleaned;
    } catch (err) {
      console.error('[brain] translateImagePrompt:', err.message);
    }
  }

  const parts = [subject];
  if (!userPickedStyle(original)) parts.push(STYLE[style] ?? STYLE.photo);
  // El remate cambia según lo que haya pedido: pedir "no text" cuando el
  // usuario quiere un titular es contradecirle en su propia petición.
  parts.push(
    wantsText(original)
      ? 'high quality, sharp focus, bold legible correctly-spelled headline typography, ' +
        'clean uncluttered background with negative space behind the headline, ' +
        'no other text anywhere, no signage, no screen text, no handwriting, no watermark'
      : 'high quality, sharp focus, no text, no watermark',
  );
  return parts.join(', ');
}

/**
 * Genera UNA imagen.
 *
 * · Con Gemini → devuelve `imageBase64` + `mimeType` (SmartPost la sube a R2).
 * · Sin Gemini → devuelve `imageUrl` de Pollinations (respaldo gratuito).
 *
 * `prompt` ya debe venir traducido (o se traduce aquí si `translate` es true).
 */
export async function generateImage({ prompt, aspect, style, seed, translate = false }) {
  const finalPrompt = translate ? await translateImagePrompt({ prompt, style }) : String(prompt);

  if (hasGemini()) {
    const { imageBase64, mimeType } = await geminiImage({ prompt: finalPrompt, aspect });
    return { imageBase64, mimeType, prompt: finalPrompt };
  }

  const size = { portrait: [1024, 1280], story: [1024, 1820], landscape: [1280, 1024] }[aspect] ?? [1024, 1024];
  const s = seed ?? Math.floor(Math.random() * 1_000_000);
  return {
    imageUrl:
      `https://image.pollinations.ai/prompt/${encodeURIComponent(finalPrompt)}` +
      `?width=${size[0]}&height=${size[1]}&nologo=true&model=flux&enhance=true&seed=${s}`,
    prompt: finalPrompt,
  };
}

async function groqText(system, user) {
  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature: 0.6,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
  const data = await res.json();
  return String(data.choices?.[0]?.message?.content ?? '').trim();
}

/* ========================================================================== */
/*  AGENTE (chat que ejecuta acciones)                                        */
/* ========================================================================== */

/**
 * Interpreta el mensaje del usuario y decide si hay que ejecutar una acción.
 * Contrato documentado en docs/AGENTE-IA.md del repo principal.
 */
export async function runAgent({ message, history = [], tools = [] }) {
  if (!hasGemini() && !hasGroq()) {
    return { reply: 'El asistente todavía no está configurado. Avísale al administrador.' };
  }

  const system = [
    'Eres el asistente de SmartPost, una app para programar publicaciones en Facebook e Instagram.',
    'Respondes en español, breve y directo.',
    'Si el usuario quiere EJECUTAR una tarea, devuelve la acción correspondiente.',
    'Herramientas disponibles:',
    JSON.stringify(tools),
    '',
    'Responde SIEMPRE con JSON válido:',
    '{"reply": "texto corto para el usuario", "action": {"type": "...", ...} }',
    'Omite "action" si el usuario solo conversa o pide algo fuera de alcance.',
    'En create_post redactas tú el "content". La zona horaria del negocio es Colombia (-05:00)',
    'y "scheduledAt" va en ISO 8601 con zona horaria.',
  ].join('\n');

  const conversation = history
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'Usuario' : 'Asistente'}: ${m.content}`)
    .join('\n');
  const user = `${conversation ? conversation + '\n' : ''}Usuario: ${message}`;

  try {
    const parsed = hasGemini()
      ? await geminiJson({ system, user, temperature: 0.4 })
      : await groqJson(system, user);
    const reply = String(parsed.reply ?? '').trim() || 'Listo.';
    const action = parsed.action && typeof parsed.action === 'object' ? parsed.action : undefined;
    return action ? { reply, action } : { reply };
  } catch (err) {
    console.error('[brain] agent:', err.message);
    return { reply: 'No pude procesar eso ahora mismo. Inténtalo otra vez.' };
  }
}
