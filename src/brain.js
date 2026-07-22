/**
 * brain.js — genera la publicación (texto) y prompts de imagen.
 *
 * Texto: Groq (si hay GROQ_API_KEY) o plantillas.
 * Imagen: se genera con Pollinations (gratis, sin clave). Si hay Groq, primero
 * convertimos el tema en un buen prompt de imagen en inglés (los modelos de
 * imagen rinden mejor así); si no, usamos el tema tal cual.
 */

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

/* ============ TEXTO ============ */
export async function generatePost({ prompt, network, tone }) {
  if (process.env.GROQ_API_KEY) {
    try {
      return await generateWithGroq({ prompt, network, tone });
    } catch (err) {
      console.error('[brain] Groq falló, uso plantilla:', err.message);
      return generateWithTemplate({ prompt, network });
    }
  }
  return generateWithTemplate({ prompt, network });
}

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
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: 0.8,
      response_format: { type: 'json_object' },
    }),
  });
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
  const data = await res.json();
  const parsed = JSON.parse(data.choices?.[0]?.message?.content ?? '{}');
  return {
    content: String(parsed.content ?? '').trim() || `Publicación sobre ${prompt}`,
    hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags.slice(0, 8) : [],
    suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions.slice(0, 3) : [],
  };
}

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
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const words = topic.toLowerCase().split(/\s+/).filter((w) => w.length > 3).slice(0, 3);
  const hashtags = ['#marketing', '#redessociales', ...words.map((w) => '#' + w.replace(/[^a-záéíóúñ0-9]/gi, ''))]
    .filter((h) => h.length > 1).slice(0, 6);
  return {
    content: `${pick(openers)}\n\n${pick(closers)}`,
    hashtags,
    suggestions: [network === 'instagram'
      ? 'En Instagram, acompaña este texto con una imagen llamativa.'
      : 'Publica entre semana por la tarde para mayor alcance.'],
  };
}

/* ============ IMAGEN ============ */

/** Convierte el tema en un prompt de imagen en inglés (mejor calidad). */
async function enhanceImagePrompt(topic) {
  if (!process.env.GROQ_API_KEY) return topic;
  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
        messages: [
          { role: 'system', content: 'You turn a social media topic into a short, vivid ENGLISH prompt for an AI image generator. Output ONLY the prompt in one line: a realistic, attractive, professional photo. No quotes, no extra text.' },
          { role: 'user', content: `Topic: "${topic}". Write the image prompt.` },
        ],
        temperature: 0.7,
      }),
    });
    if (!res.ok) return topic;
    const data = await res.json();
    const out = String(data.choices?.[0]?.message?.content ?? '').trim().replace(/^["']|["']$/g, '');
    return out || topic;
  } catch {
    return topic;
  }
}

/** Genera la URL de una imagen con Pollinations (gratis). La imagen se crea al abrir la URL. */
export async function generateImage({ prompt }) {
  const enhanced = await enhanceImagePrompt(prompt);
  const finalPrompt = `${enhanced}, high quality, professional photography, social media post`;
  const seed = Math.floor(Math.random() * 1_000_000);
  const imageUrl =
    `https://image.pollinations.ai/prompt/${encodeURIComponent(finalPrompt)}` +
    `?width=1024&height=1024&nologo=true&model=flux&seed=${seed}`;
  return { imageUrl, prompt: enhanced };
}