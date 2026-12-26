import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { GoogleGenAI } from '@google/genai';
import { connectCorsMiddleware } from './connectRoutes';

const FIREBASE_PROJECT_ID = 'success-allies-2026-za';

function cleanEnv(val?: string): string {
  return (val || '').replace(/^['"\s]+|['"\s]+$/g, '').trim();
}

function getWhatsAppConfig() {
  return {
    verifyToken: cleanEnv(process.env.WHATSAPP_VERIFY_TOKEN),
    appSecret: cleanEnv(process.env.WHATSAPP_APP_SECRET),
    accessToken: cleanEnv(process.env.WHATSAPP_ACCESS_TOKEN),
    phoneNumberId: cleanEnv(process.env.WHATSAPP_PHONE_NUMBER_ID),
    officialNumber: cleanEnv(process.env.WHATSAPP_OFFICIAL_NUMBER),
    geminiKey: cleanEnv(process.env.GEMINI_API_KEY || process.env.API_KEY),
  };
}

function getVerifierAuth() {
  const existing = getApps().find((a) => a.name === 'connect-verifier');
  const app =
    existing ||
    initializeApp(
      {
        projectId: FIREBASE_PROJECT_ID,
      },
      'connect-verifier'
    );
  return getAuth(app);
}

export function verifyWhatsAppSignature(params: {
  rawBody: Buffer;
  signatureHeader?: string;
  appSecret: string;
}): boolean {
  if (!params.appSecret) return true; // If appSecret is omitted in local dev, skip HMAC enforcement
  const sig = (params.signatureHeader || '').trim();
  if (!sig.startsWith('sha256=')) return false;
  const expected = `sha256=${crypto
    .createHmac('sha256', params.appSecret)
    .update(params.rawBody)
    .digest('hex')}`;
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const PRIVATE_QUERY_PATTERN =
  /\b(my\s+balance|how\s+much\s+(have\s+i|do\s+i)\s+saved|member\s+list|phone\s+number|fuliza|mpesa\s+sms|all\s+members|transaction\s+history|receipt\s+details|ledger|password|pin)\b/i;

async function generatePublicWhatsAppSavaReply(
  incomingText: string,
  geminiKey: string
): Promise<string> {
  const trimmed = incomingText.trim();
  if (!trimmed) {
    return 'Welcome to Success Allies (SAVA). Ask me about the 2027 fortnightly Monday meetings (21:00 EAT), membership rules, *334# payments via AllyMember, or the official portal: https://success-allies-2026-za.web.app';
  }

  if (PRIVATE_QUERY_PATTERN.test(trimmed)) {
    return 'For your privacy and security, private member balances, receipts, and financial records are never disclosed over WhatsApp. Please sign in to https://success-allies-2026-za.web.app or ask SAVA inside your authenticated AllyMember/portal dashboard.';
  }

  const deterministicFallback = [
    'Hello from *Success Allies Virtual Assistant (SAVA)*.',
    '• Portal: https://success-allies-2026-za.web.app',
    '• 2027 Meetings: Fortnightly Mondays starting 4 Jan 2027 at 21:10 EAT (agenda & link dispatch at 8:10 AM, 8:30 PM & 9:00 PM EAT; link activates 9:00 PM EAT; check-in opens 19:00 EAT).',
    '• Weekly Contribution: KSh 200 (25% Group Growth / 75% Individual Savings).',
    '• Loan Eligibility: Unlocks after 1 full year anniversary (26 Oct 2027), powered privately by your 6-month financial SMS behavior inside AllyMember.',
    'For personal account queries, sign in at https://success-allies-2026-za.web.app.',
  ].join('\n');

  if (!geminiKey) {
    return deterministicFallback;
  }

  const systemInstruction = [
    'You are SAVA (Success Allies Virtual Assistant) replying via the official Success Allies WhatsApp support channel.',
    'STRICT NON-DISCLOSURE RULES:',
    '- NEVER disclose or invent individual member names, phone numbers, savings balances, loan amounts, receipts, or private SMS metrics.',
    '- NEVER discuss unrelated topics outside Success Allies welfare group operations.',
    '- Approved public facts only: Official portal is https://success-allies-2026-za.web.app. Meetings in 2027–Q1 2028 run fortnightly on Mondays starting 2027-01-04 at 21:10 EAT (33 scheduled sequenced sittings through 2028-03-27). The automated agenda and meeting link dispatch at 8:10 AM EAT, 8:30 PM EAT, and 9:00 PM EAT; auto-generated meeting links stay locked until 9:00 PM EAT (early entry from 9:00 PM EAT for 9:10 PM EAT start); check-in opens at 7:00 PM EAT. Weekly contribution target is KSh 200 (25% Group Growth / 75% Individual Savings). Keep replies under 700 characters and direct private balance questions to the authenticated portal.',
  ].join('\n');

  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const models = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;
  for (const model of models) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: trimmed.slice(0, 800) }] }],
        config: { systemInstruction },
      });
      if (resp.text?.trim()) {
        return resp.text.trim().slice(0, 1200);
      }
    } catch {
      // Fail over cleanly
    }
  }
  return deterministicFallback;
}

export function createWhatsAppRouter() {
  const router = express.Router();
  router.use(connectCorsMiddleware);

  router.get('/status', (_req: Request, res: Response) => {
    const cfg = getWhatsAppConfig();
    const missingFields: string[] = [];
    if (!cfg.verifyToken) missingFields.push('WHATSAPP_VERIFY_TOKEN');
    if (!cfg.appSecret) missingFields.push('WHATSAPP_APP_SECRET');
    if (!cfg.accessToken) missingFields.push('WHATSAPP_ACCESS_TOKEN');
    if (!cfg.phoneNumberId) missingFields.push('WHATSAPP_PHONE_NUMBER_ID');

    res.json({
      webhookConfigured: Boolean(cfg.verifyToken),
      messagingConfigured: Boolean(cfg.accessToken && cfg.phoneNumberId),
      signatureVerificationActive: Boolean(cfg.appSecret),
      officialNumberSet: Boolean(cfg.officialNumber),
      geminiConfigured: Boolean(cfg.geminiKey),
      missingFields,
    });
  });

  // Meta WhatsApp Cloud API Webhook Verification
  router.get('/webhook', (req: Request, res: Response) => {
    const cfg = getWhatsAppConfig();
    const mode = String(req.query['hub.mode'] || '');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');

    if (mode !== 'subscribe' || !cfg.verifyToken) {
      res.sendStatus(403);
      return;
    }

    const a = Buffer.from(token, 'utf8');
    const b = Buffer.from(cfg.verifyToken, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.sendStatus(403);
      return;
    }

    res.status(200).send(challenge);
  });

  // Meta WhatsApp Cloud API Incoming Messages
  router.post(
    '/webhook',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req: Request, res: Response) => {
      const cfg = getWhatsAppConfig();
      const rawBuf = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(JSON.stringify(req.body || {}), 'utf8');

      const sigHeader = req.header('x-hub-signature-256');
      if (!verifyWhatsAppSignature({ rawBody: rawBuf, signatureHeader: sigHeader, appSecret: cfg.appSecret })) {
        res.status(401).json({ error: 'Invalid WhatsApp webhook signature.' });
        return;
      }

      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'Malformed webhook JSON.' });
        return;
      }

      // Acknowledge Meta quickly after parsing valid payload, then process replies best-effort
      res.status(200).json({ received: true });

      try {
        const entries = Array.isArray(payload.entry) ? payload.entry : [];
        for (const entry of entries) {
          const changes = Array.isArray((entry as { changes?: unknown[] }).changes)
            ? ((entry as { changes: unknown[] }).changes)
            : [];
          for (const change of changes) {
            const value = (change as { value?: { messages?: Array<{ from?: string; text?: { body?: string }; type?: string }> } }).value;
            const messages = Array.isArray(value?.messages) ? value!.messages : [];
            for (const msg of messages) {
              const from = (msg.from || '').trim();
              const bodyText = msg.type === 'text' ? msg.text?.body || '' : '';
              if (!from || !bodyText) continue;

              const replyText = await generatePublicWhatsAppSavaReply(bodyText, cfg.geminiKey);
              if (cfg.accessToken && cfg.phoneNumberId) {
                await fetch(
                  `https://graph.facebook.com/v22.0/${encodeURIComponent(cfg.phoneNumberId)}/messages`,
                  {
                    method: 'POST',
                    headers: {
                      Authorization: `Bearer ${cfg.accessToken}`,
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                      messaging_product: 'whatsapp',
                      to: from,
                      type: 'text',
                      text: { body: replyText },
                    }),
                  }
                );
              }
            }
          }
        }
      } catch (err) {
        console.warn('[WhatsApp Webhook async reply error]', err instanceof Error ? err.message : err);
      }
    }
  );

  // Authenticated Private Member Loan Credit Reasoning (receives ONLY aggregate numeric metrics, NEVER raw SMS)
  router.post('/loan-reasoning', express.json({ limit: '1mb' }), async (req: Request, res: Response) => {
    const authHeader = req.header('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Authentication required for private SAVA loan coaching.' });
      return;
    }

    try {
      const decoded = await getVerifierAuth().verifyIdToken(token);
      if (!decoded.email_verified) {
        res.status(403).json({ error: 'Verified email required.' });
        return;
      }

      const rawBodyObj = (req.body || {}) as Record<string, unknown>;
      for (const k of Object.keys(rawBodyObj)) {
        if (/rawsms|smsbody|smstext|rawmessage|messagebody|otp|pin\b|password/i.test(k)) {
          res.status(400).json({ error: `Zero-trust rejection: raw SMS/OTP/PIN field "${k}" is prohibited.` });
          return;
        }
      }

      const cfg = getWhatsAppConfig();
      const body = rawBodyObj as {
        combinedRating?: number;
        combinedRatingOutOf100?: number;
        recommendedLimitKes?: number;
        recommendedLoanLimitKes?: number;
        verifiedSavingsKes?: number;
        mpesaMonthlyInflowKes?: number;
        fulizaUsageCount6m?: number;
        fulizaRepaidOnTimeRatio?: number;
        hustlerFundRepaymentScore?: number;
        bankCashflowConsistencyScore?: number;
        anniversaryUnlockDate?: string;
        eligibleNow?: boolean;
        language?: string;
      };

      const resolvedRating = Number(body.combinedRating ?? body.combinedRatingOutOf100 ?? 0);
      const resolvedLimit = Number(body.recommendedLimitKes ?? body.recommendedLoanLimitKes ?? 0);
      const unlockDate = body.anniversaryUnlockDate || '2027-10-26';

      const deterministicText = [
        `Your SAVA Credit Intelligence score is ${Math.round(resolvedRating)}/100.`,
        body.eligibleNow
          ? `Current available loan limit: KES ${Math.round(resolvedLimit).toLocaleString('en-KE')} based on KES ${Math.round(body.verifiedSavingsKes ?? 0).toLocaleString('en-KE')} verified savings.`
          : `Current Available Loan Limit: KSh 0.00 (loan disbursements begin on ${unlockDate} / 26 October 2027). Future estimated eligibility (simulation only): KES ${Math.round(resolvedLimit).toLocaleString('en-KE')} based on KES ${Math.round(body.verifiedSavingsKes ?? 0).toLocaleString('en-KE')} verified savings and 6-month repayment signals.`,
        body.eligibleNow
          ? 'Keep weekly contributions consistent before submitting a formal loan application.'
          : 'Continue consistent weekly savings and timely Fuliza/Hustler Fund repayments so your score strengthens ahead of 26 October 2027.',
      ].join(' ');

      if (!cfg.geminiKey) {
        res.json({ reasoning: deterministicText, model: 'sava-deterministic' });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey: cfg.geminiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const prompt = [
        `Provide a concise, encouraging 3-sentence private financial coaching summary for a Success Allies member (UID ${decoded.uid.slice(0, 6)}...) in ${body.language === 'sw' ? 'Kiswahili' : body.language === 'sheng' ? 'Kenyan Sheng' : 'clear English'}:`,
        `- SAVA Credit Score: ${resolvedRating}/100`,
        `- Current Available Loan Limit TODAY: ${body.eligibleNow ? `KES ${resolvedLimit}` : 'KSh 0.00 (loans begin 26 October 2027)'}`,
        `- Future Estimated Eligibility (Simulation Only, post-${unlockDate}): KES ${resolvedLimit}`,
        `- Verified Cooperative Savings (75% Share): KES ${Number(body.verifiedSavingsKes ?? 0)}`,
        `- Estimated Monthly M-Pesa Inflow (6-mo avg): KES ${Number(body.mpesaMonthlyInflowKes ?? 0)}`,
        `- Fuliza 6-mo usage count: ${Number(body.fulizaUsageCount6m ?? 0)}, On-time repayment ratio: ${Number(body.fulizaRepaidOnTimeRatio ?? 100)}%`,
        `- Hustler Fund repayment score: ${Number(body.hustlerFundRepaymentScore ?? 75)}/100, Bank cashflow score: ${Number(body.bankCashflowConsistencyScore ?? 75)}/100`,
        `- Eligibility unlocked today: ${body.eligibleNow ? 'YES' : 'NO (unlocks 26 October 2027 EAT)'}`,
        'Explain practically what helps raise their 0-100 score and clarify that financial SMS summaries stay strictly private to them.',
      ].join('\n');

      for (const model of ['gemini-3.5-flash-lite', 'gemini-helium'] as const) {
        try {
          const resp = await ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
          });
          if (resp.text?.trim()) {
            res.json({ reasoning: resp.text.trim().slice(0, 1400), model });
            return;
          }
        } catch {
          // Next model
        }
      }

      res.json({ reasoning: deterministicText, model: 'sava-deterministic' });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Unable to verify Firebase token.',
      });
    }
  });

  return router;
}
