import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import {
  engineInfo,
  generateIdeas,
  generateImage,
  generatePost,
  improveImagePrompt,
  runAgent,
  suggestHashtags,
  translateImagePrompt,
} from './brain.js';

const app = express();
app.use(cors());
// Las imágenes vuelven en base64: el cuerpo de salida es grande, el de entrada no.
app.use(express.json({ limit: '2mb' }));

/** Clave compartida con el backend principal (opcional pero recomendada). */
const checkSecret = (req, res) => {
  const secret = process.env.AI_SHARED_SECRET;
  if (secret && req.get('x-ai-key') !== secret) {
    res.status(401).json({ error: 'No autorizado' });
    return false;
  }
  return true;
};

/** Envuelve un handler async y responde 500 con un mensaje legible. */
const handler = (name, fn) => async (req, res) => {
  if (!checkSecret(req, res)) return;
  try {
    res.json(await fn(req));
  } catch (err) {
    console.error(`[${name}]`, err);
    res.status(502).json({ error: err.message || `No se pudo completar ${name}` });
  }
};

app.get('/health', (_req, res) => res.json({ status: 'ok', ...engineInfo() }));
app.get('/status', (_req, res) => res.json(engineInfo()));

/* -------------------------------------------------------------------------- */
/*  Texto                                                                     */
/* -------------------------------------------------------------------------- */

// POST /generate → { content, variants, hashtags, suggestions }
app.post(
  '/generate',
  handler('generate', (req) => {
    const prompt = String(req.body?.prompt ?? '').trim();
    if (!prompt) throw new Error('Falta el campo "prompt"');
    console.log(`📝 /generate — "${prompt.slice(0, 60)}"`);
    return generatePost({
      prompt,
      network: req.body?.network,
      tone: req.body?.tone,
      variants: req.body?.variants,
    });
  }),
);

/**
 * POST /ideas → { ideas: [{ type, title, note }], engine }
 *
 * IDEAS, no publicaciones. Ver el comentario de `generateIdeas` en brain.js:
 * esto existe porque el tablero de ideas estaba llamando a /generate y devolvía
 * copys terminados, indistinguibles de la pantalla de publicaciones.
 */
app.post(
  '/ideas',
  handler('ideas', (req) => {
    const topic = String(req.body?.topic ?? '').trim();
    if (!topic) throw new Error('Falta el campo "topic"');
    console.log(`💡 /ideas — "${topic.slice(0, 50)}" (tipo: ${req.body?.type ?? 'variado'})`);
    return generateIdeas({
      topic,
      type: req.body?.type,
      network: req.body?.network,
      count: req.body?.count,
    });
  }),
);

// POST /hashtags → { hashtags }
app.post(
  '/hashtags',
  handler('hashtags', (req) => {
    const content = String(req.body?.content ?? '').trim();
    if (!content) throw new Error('Falta el campo "content"');
    console.log(`#️⃣  /hashtags — "${content.slice(0, 40)}"`);
    return suggestHashtags({
      content,
      network: req.body?.network,
      sector: req.body?.sector,
      brand: req.body?.brand,
      postType: req.body?.postType,
      exclude: Array.isArray(req.body?.exclude) ? req.body.exclude : [],
    });
  }),
);

// POST /translate-prompt → { prompt } (idea en español → prompt de imagen en inglés)
app.post(
  '/translate-prompt',
  handler('translate-prompt', async (req) => {
    const prompt = String(req.body?.prompt ?? '').trim();
    if (!prompt) throw new Error('Falta el campo "prompt"');
    return { prompt: await translateImagePrompt({ prompt, style: req.body?.style }) };
  }),
);

/* -------------------------------------------------------------------------- */
/*  Imagen                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * POST /generate-image
 * Con Gemini devuelve { imageBase64, mimeType, prompt }.
 * Sin Gemini devuelve { imageUrl, prompt } (Pollinations).
 * El backend principal sube el base64 a R2 y guarda una URL permanente.
 */
app.post(
  '/generate-image',
  handler('generate-image', (req) => {
    const prompt = String(req.body?.prompt ?? '').trim();
    if (!prompt) throw new Error('Falta el campo "prompt"');
    console.log(`🖼️  /generate-image — "${prompt.slice(0, 60)}" (${engineInfo().image})`);
    return generateImage({
      prompt,
      aspect: req.body?.aspect,
      style: req.body?.style,
      seed: req.body?.seed,
      // Si el backend ya tradujo el prompt, no lo volvemos a traducir.
      translate: req.body?.translate === true,
    });
  }),
);

/**
 * POST /improve-prompt
 * Devuelve la idea del usuario reescrita como descripción de imagen, EN ESPAÑOL,
 * para enseñársela antes de gastar una imagen del cupo.
 */
app.post(
  '/improve-prompt',
  handler('improve-prompt', (req) => {
    const prompt = String(req.body?.prompt ?? '').trim();
    if (!prompt) throw new Error('Falta el campo "prompt"');
    console.log(`\u2728 /improve-prompt \u2014 "${prompt.slice(0, 60)}"`);
    return improveImagePrompt({ prompt });
  }),
);

/* -------------------------------------------------------------------------- */
/*  Agente                                                                    */
/* -------------------------------------------------------------------------- */

// POST /agent → { reply, action? }
app.post(
  '/agent',
  handler('agent', (req) => {
    const message = String(req.body?.message ?? '').trim();
    if (!message) throw new Error('Falta el campo "message"');
    console.log(`🤖 /agent — "${message.slice(0, 60)}"`);
    return runAgent({
      message,
      history: Array.isArray(req.body?.history) ? req.body.history : [],
      tools: Array.isArray(req.body?.tools) ? req.body.tools : [],
    });
  }),
);

const port = process.env.PORT || 8000;
app.listen(port, () => {
  const { text, image } = engineInfo();
  console.log(`🤖 SmartPost AI escuchando en :${port}`);
  console.log(`   Texto: ${text} · Imágenes: ${image}`);
  if (text === 'plantillas') {
    console.warn('   ⚠️  Sin GEMINI_API_KEY ni GROQ_API_KEY: se usan plantillas de ejemplo.');
  }
});
