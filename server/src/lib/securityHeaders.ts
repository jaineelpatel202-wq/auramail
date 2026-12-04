import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';

/** sha256 source expressions for the inline <script>s in the built index.html (the pre-paint theme script). */
export function inlineScriptHashes(indexHtml: string): string[] {
  const hashes: string[] = [];
  for (const m of indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    hashes.push(`'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
  }
  return hashes;
}

/**
 * Content-Security-Policy for the production app. Email bodies render in sandboxed srcdoc iframes that inherit this
 * policy, so remote images/fonts and inline styles stay allowed; scripts, plugins, framing and form targets don't.
 */
export function contentSecurityPolicy(scriptHashes: string[]): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "font-src 'self' data: https:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-src 'self' blob:",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}

export function securityHeaders() {
  let csp: string | null = null;
  if (config.isProd) {
    let html = '';
    try {
      html = fs.readFileSync(path.join(config.clientDist, 'index.html'), 'utf8');
    } catch {
      /* API-only deployment */
    }
    csp = contentSecurityPolicy(inlineScriptHashes(html));
  }
  // HSTS whenever cookies are Secure (production unless AURAMAIL_INSECURE_COOKIES=1), not only when PUBLIC_URL says
  // https: the live site was served over HTTPS without it because PUBLIC_URL wasn't an https:// address. Browsers
  // ignore the header on a plain-HTTP response, so sending it there is harmless.
  const https = config.publicUrl.startsWith('https://') || config.secureTransport;

  return (_req: Request, res: Response, next: NextFunction) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      // Pages AuraMail opens (links in email) can't reach back into this window, and other sites can't embed our files.
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    // Development skips CSP: the Vite dev server injects inline scripts for hot reload.
    if (csp) res.set('Content-Security-Policy', csp);
    if (https) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}
