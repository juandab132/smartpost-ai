import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { generatePost, generateImage } from './brain.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const checkSecret = (req, res) => {
  const secret = process.env.AI_SHARED_SECRET;
  if (secret && req.get('x-ai-key') !== secret) {
    res.status(401).json({ error: 'No autorizado' });
    return false;
  }
  return true;
};

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// Texto
app.post('/generate', async (req, res) => {
  if (!checkSecret(req, res)) return;
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'Falta el campo "prompt"' });
  const usingGroq = Boolean(process.env.GROQ_API_KEY);
  console.log(`📝 /generate — "${prompt.slice(0, 50)}" (modo: ${usingGroq ? 'Groq' : 'plantillas'})`);
  try {
    res.json(await generatePost({ prompt, network: req.body?.network, tone: req.body?.tone }));
  } catch (err) {
    console.error('[generate] error:', err);
    res.status(500).json({ error: 'No se pudo generar la publicación' });
  }
});

// Imagen
app.post('/generate-image', async (req, res) => {
  if (!checkSecret(req, res)) return;
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'Falta el campo "prompt"' });
  console.log(`🖼️  /generate-image — "${prompt.slice(0, 50)}"`);
  try {
    res.json(await generateImage({ prompt }));
  } catch (err) {
    console.error('[generate-image] error:', err);
    res.status(500).json({ error: 'No se pudo generar la imagen' });
  }
});

const port = process.env.PORT || 8000;
app.listen(port, () => {
  const usingGroq = Boolean(process.env.GROQ_API_KEY);
  console.log(`🤖 SmartPost AI escuchando en :${port}`);
  console.log(`   Texto: ${usingGroq ? '✅ Groq (IA real)' : '⚠️  plantillas'} · Imágenes: ✅ Pollinations (gratis)`);
});