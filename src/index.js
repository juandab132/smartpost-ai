import 'dotenv/config'; // carga el archivo .env (para pruebas locales)
import cors from 'cors';
import express from 'express';
import { generatePost } from './brain.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

/** Verificación de que el servicio está vivo (Railway la usa como healthcheck). */
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

/**
 * POST /generate — genera una publicación a partir de un prompt.
 * Contrato:
 *   Recibe: { prompt: string, network?: 'facebook'|'instagram', tone?: string }
 *   Devuelve: { content: string, hashtags: string[], suggestions: string[] }
 */
app.post('/generate', async (req, res) => {
  const secret = process.env.AI_SHARED_SECRET;
  if (secret && req.get('x-ai-key') !== secret) {
    return res.status(401).json({ error: 'No autorizado' });
  }

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'Falta el campo "prompt"' });

  const usingGroq = Boolean(process.env.GROQ_API_KEY);
  console.log(`📝 /generate — "${prompt.slice(0, 50)}" (modo: ${usingGroq ? 'Groq (IA real)' : 'plantillas'})`);

  try {
    const result = await generatePost({
      prompt,
      network: req.body?.network,
      tone: req.body?.tone,
    });
    res.json(result);
  } catch (err) {
    console.error('[generate] error:', err);
    res.status(500).json({ error: 'No se pudo generar la publicación' });
  }
});

const port = process.env.PORT || 8000;
app.listen(port, () => {
  const usingGroq = Boolean(process.env.GROQ_API_KEY);
  console.log(`🤖 SmartPost AI escuchando en :${port}`);
  console.log(`   Cerebro: ${usingGroq ? '✅ Groq (IA real)' : '⚠️  plantillas (sin GROQ_API_KEY)'}`);
});