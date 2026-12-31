import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { getExpressApp } from '../server.ts';

/**
 * Vercel Serverless Function entrypoint for all `/api/*` backend routes.
 * Disable Vercel's default body parser so Meta webhook routes receive the exact
 * raw request body bytes required for `X-Hub-Signature-256` HMAC verification.
 */
export const config = {
  api: {
    bodyParser: false,
    externalResolver: true,
  },
};

let cachedApp: Express | null = null;

function sendJsonError(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify({ ok: false, error: message, status });
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (!cachedApp) {
      cachedApp = await getExpressApp();
    }
    await new Promise<void>((resolve, reject) => {
      res.once('finish', resolve);
      res.once('close', resolve);
      try {
        cachedApp!(req as Parameters<Express>[0], res as Parameters<Express>[1]);
      } catch (err) {
        reject(err);
      }
    });
  } catch (err) {
    cachedApp = null;
    console.error(
      JSON.stringify({
        scope: 'vercel_api_handler',
        url: req.url || '',
        error: err instanceof Error ? err.message.slice(0, 240) : 'unknown_error',
      })
    );
    sendJsonError(res, 500, 'সার্ভার সাময়িকভাবে ত্রুটির সম্মুখীন হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।');
  }
}
