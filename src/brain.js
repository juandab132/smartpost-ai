/**
 * brain.js — el "cerebro" que genera la publicación.
 *
 * Dos modos, automáticos según la configuración:
 *   1. Si hay GROQ_API_KEY  -> usa un modelo real (Groq, gratis) y devuelve
 *      texto de calidad. Groq es una API compatible con OpenAI, muy rápida y
 *      con un plan gratuito generoso.
 *   2. Si NO hay clave      -> usa un generador de plantillas (heurístico).
 *      No es "inteligente", pero funciona sin costo ni modelo, ideal para
 *      probar todo el flujo de punta a punta desde ya.
 *
 * En ambos casos devuelve SIEMPRE el mismo formato (el "contrato"):
 *   { content: string, hashtags: string[], suggestions: string[] }
 */

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

/** Punto de entrada: genera una publicación a partir del prompt. */
export async function generatePost({ prompt, network, tone }) {
  if (process.env.GROQ_API_KEY) {
    try {
      return await generateWithGroq({ prompt, network, tone });
    } catch (err) {
      console.error('[brain] Groq falló, uso plantilla:', err.message);
      // Si el modelo falla, no dejamos al usuario sin respuesta.
      return generateWithTemplate({ prompt, network });
    }
  }
  return generateWithTemplate({ prompt, network });
}

/* ---------- Modo 1: modelo real (Groq, gratis) ---------- */
async function generateWithGroq({ prompt, network, tone }) {
  const net = network ? ` para ${network}` : '';
  const toneTxt = tone ? ` Tono: ${tone}.` : '';

  const system =
    'Eres un experto en marketing de redes sociales. Escribes publicaciones ' +
    'atractivas, claras y en español. Respondes SIEMPRE en JSON válido, sin texto extra.';
  const user =
    `Crea una publicación de redes sociales${net} sobre: "${prompt}".${toneTxt} ` +
    'Devuelve un JSON con esta forma exacta: ' +
    '{"content": "el texto del post (2-4 frases, con emojis si encajan)", ' +
    '"hashtags": ["#uno","#dos","#tres"], ' +
    '"suggestions": ["una recomendación breve para publicar mejor"]}';

  const res = await fetch(GROQ_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature: 0.8,
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content ?? '{}';
  const parsed = JSON.parse(raw);

  return {
    content: String(parsed.content ?? '').trim() || `Publicación sobre ${prompt}`,
    hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags.slice(0, 8) : [],
    suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 3) : [],
  };
}

/* ---------- Modo 2: plantillas (gratis, sin modelo) ---------- */
function generateWithTemplate({ prompt, network }) {
  const topic = (prompt || 'tu marca').trim().replace(/\.$/, '');
  const cap = topic.charAt(0).toUpperCase() + topic.slice(1);

  const openers = [
    `✨ ${cap}: esto es justo lo que estabas esperando.`,
    `🚀 Hablemos de ${topic}. Te contamos por qué importa.`,
    `📣 Novedad sobre ${topic} — no te lo pierdas.`,
    `💡 ${cap} explicado en segundos.`,
  ];
  const closers = [
    '¿Qué opinas? Cuéntanos en los comentarios 👇',
    'Guarda este post para tenerlo a mano. 🔖',
    'Comparte con alguien a quien le sirva. 🙌',
    'Escríbenos para más información. 💬',
  ];

  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const words = topic.toLowerCase().split(/\s+/).filter((w) => w.length > 3).slice(0, 3);
  const hashtags = ['#marketing', '#redessociales', ...words.map((w) => '#' + w.replace(/[^a-záéíóúñ0-9]/gi, ''))]
    .filter((h) => h.length > 1)
    .slice(0, 6);

  const content = `${pick(openers)}\n\n${pick(closers)}`;
  const suggestions = [
    network === 'instagram'
      ? 'En Instagram, acompaña este texto con una imagen llamativa.'
      : 'Publica entre semana por la tarde para mayor alcance.',
  ];

  return { content, hashtags, suggestions };
}
