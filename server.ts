import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, type Content } from '@google/genai';
import { connectCorsMiddleware, createConnectRouter } from './server/connectRoutes';
import { createWhatsAppRouter } from './server/whatsappRoutes';
import { createCreditRouter } from './server/creditRoutes';
import { createReceiptRouter } from './server/receiptRoutes';
import { createUssdRouter } from './server/ussdRoutes';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ALLOWED_SAVA_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen']);
let hydrogenCooldownUntil = 0;

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use('/api/connect', createConnectRouter());
  app.use('/api/whatsapp', createWhatsAppRouter());
  app.use('/api/credit', createCreditRouter());
  app.use('/api/receipts', createReceiptRouter());
  app.use('/api/ussd', createUssdRouter());
  app.use('/api/sava', connectCorsMiddleware);
  app.use(express.json({ limit: '10mb' }));

  app.post('/api/sava/generate', async (req, res) => {
    const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '')
      .replace(/^['"\s]+|['"\s]+$/g, '')
      .trim();
    if (!apiKey) {
      res.status(503).json({
        error: 'Assistant service is temporarily unavailable. Please try again shortly.',
      });
      return;
    }

    const body = (req.body || {}) as {
      model?: string;
      isLeadership?: boolean;
      contents?: Content[];
      systemInstruction?: string;
    };

    const requestedModel =
      typeof body.model === 'string' && ALLOWED_SAVA_MODELS.has(body.model)
        ? body.model
        : 'gemini-3.5-flash-lite';

    if (!Array.isArray(body.contents) || body.contents.length === 0) {
      res.status(400).json({ error: 'Invalid SAVA prompt contents.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      type ServerSavaModel = 'gemini-3.5-flash-lite' | 'gemini-helium' | 'gemini-4-hydrogen';

      const callModelWithTimeout = async (modelName: ServerSavaModel, timeoutMs: number) => {
        const requestPromise = ai.models.generateContent({
          model: modelName,
          contents: body.contents!,
          config: {
            systemInstruction:
              typeof body.systemInstruction === 'string' ? body.systemInstruction : undefined,
            thinkingConfig: {
              thinkingLevel:
                modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL,
            },
          },
        });
        const timeoutPromise = new Promise<never>((_, reject) => {
          setTimeout(() => {
            reject(new Error(`Model ${modelName} timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        });
        return Promise.race([requestPromise, timeoutPromise]);
      };

      const isTransientErr = (e: unknown): boolean => {
        const m = e instanceof Error ? e.message : String(e);
        const s = (e as { status?: number })?.status;
        return (
          s === 503 ||
          s === 429 ||
          s === 404 ||
          /503|429|404|NOT_FOUND|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|timed out/i.test(m)
        );
      };

      const baseChain: ServerSavaModel[] =
        requestedModel === 'gemini-4-hydrogen'
          ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-helium']
          : requestedModel === 'gemini-helium'
            ? ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']
            : ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'];

      const modelChain =
        Date.now() < hydrogenCooldownUntil
          ? baseChain.filter((m) => m !== 'gemini-4-hydrogen')
          : baseChain;

      let response: Awaited<ReturnType<typeof callModelWithTimeout>> | null = null;
      let activeModel: ServerSavaModel = modelChain[0] || 'gemini-3.5-flash-lite';
      let lastErr: unknown = null;

      for (let i = 0; i < modelChain.length; i += 1) {
        const candidate = modelChain[i];
        activeModel = candidate;
        try {
          response = await callModelWithTimeout(
            candidate,
            candidate === 'gemini-4-hydrogen' ? 8000 : 10000
          );
          if (response.text && response.text.trim()) {
            break;
          }
        } catch (err: unknown) {
          lastErr = err;
          if (candidate === 'gemini-4-hydrogen' && isTransientErr(err)) {
            hydrogenCooldownUntil = Date.now() + 300_000;
          }
          if (!isTransientErr(err)) {
            throw err;
          }
          console.warn(`[SAVA] ${candidate} transient spike; failing over...`);
          if (i < modelChain.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 150));
          }
        }
      }

      if (!response && lastErr) {
        throw lastErr;
      }

      res.json({
        text: response?.text || '',
        model: activeModel,
      });
    } catch (err: unknown) {
      const errObj = err as { status?: number; message?: string };
      const statusCode =
        typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600
          ? errObj.status
          : 500;
      const errMessage =
        err instanceof Error ? err.message : 'Unable to generate assistant response right now.';
      console.error('[SAVA /api/sava/generate error]', statusCode, errMessage);
      res.status(statusCode).json({ error: 'Unable to generate assistant response right now.' });
    }
  });

  const downloadsDir = path.resolve(__dirname, 'public/downloads');
  app.get('/downloads/:filename', (req, res, next) => {
    const safeName = path.basename(req.params.filename);
    const targetFile = path.join(downloadsDir, safeName);
    if (fs.existsSync(targetFile)) {
      res.download(targetFile, safeName);
    } else {
      next();
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { maxAge: '7d' }));
    app.get('/{*splat}', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Success Allies Portal server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
