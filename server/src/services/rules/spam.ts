/**
 * OWNER: Agent B. Spam classifier: per-user naive Bayes (Robinson/Fisher, encrypted model) + heuristics.
 */
import type { UserSettings } from '@shared/types';
import { db, placeholders } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import type { StoredMeta } from '../store';
import { domainOfAddress, keywordHits, registrableDomain, tldOf, tokenize } from './text';

/* ───────────────────────── Model storage ───────────────────────── */

interface SpamModel {
  v: 1;
  spamDocs: number;
  hamDocs: number;
  /** token → [spam count, ham count] */
  tokens: Record<string, [number, number]>;
  /** message id → label (1 spam / 0 ham) so relabelling can undo earlier training */
  trained: Record<string, 0 | 1>;
}

const MAX_VOCAB = 20_000;
const PRUNE_TO = 16_000;
const MAX_TRAINED = 5_000;

const models = new Map<string, SpamModel>();

const emptyModel = (): SpamModel => ({ v: 1, spamDocs: 0, hamDocs: 0, tokens: {}, trained: {} });

export function loadModel(userId: string): SpamModel {
  const cached = models.get(userId);
  if (cached) return cached;
  const row = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM spam_models WHERE user_id = ?').get(userId);
  const model = row ? tryDecryptJson<SpamModel>(userId, row.data_enc, emptyModel()) : emptyModel();
  if (!model.trained) model.trained = {};
  models.set(userId, model);
  return model;
}

function saveModel(userId: string, model: SpamModel) {
  db.prepare(
    `INSERT INTO spam_models (user_id, data_enc, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`,
  ).run(userId, encryptJson(userId, model), Date.now());
  models.set(userId, model);
}

export function forgetSpamModel(userId: string) {
  models.delete(userId);
}

function prune(model: SpamModel) {
  const entries = Object.entries(model.tokens);
  if (entries.length <= MAX_VOCAB) return;
  entries.sort((a, b) => a[1][0] + a[1][1] - (b[1][0] + b[1][1]));
  const removeCount = entries.length - PRUNE_TO;
  for (let i = 0; i < removeCount; i++) delete model.tokens[entries[i][0]];
}

function applyTokens(model: SpamModel, tokens: string[], isSpam: boolean, delta: 1 | -1) {
  const idx = isSpam ? 0 : 1;
  for (const t of tokens) {
    const counts = model.tokens[t] ?? [0, 0];
    counts[idx] = Math.max(0, counts[idx] + delta);
    if (counts[0] === 0 && counts[1] === 0) delete model.tokens[t];
    else model.tokens[t] = counts;
  }
  if (isSpam) model.spamDocs = Math.max(0, model.spamDocs + delta);
  else model.hamDocs = Math.max(0, model.hamDocs + delta);
}

/* ───────────────────────── Bayes ───────────────────────── */

function chi2Q(x2: number, v: number): number {
  const m = x2 / 2;
  let sum = Math.exp(-m);
  let term = sum;
  for (let i = 1; i < v / 2; i++) {
    term *= m / i;
    sum += term;
  }
  return Math.min(sum, 1);
}

/** Returns { probability, confidence 0..1 } */
export function bayesScore(model: SpamModel, tokens: string[]): { probability: number; confidence: number } {
  if (model.spamDocs < 3 || model.hamDocs < 3) return { probability: 0.5, confidence: 0 };
  const probs: number[] = [];
  for (const t of tokens) {
    const counts = model.tokens[t];
    if (!counts) continue;
    const [sc, hc] = counts;
    const ps = Math.min(1, sc / model.spamDocs);
    const ph = Math.min(1, hc / model.hamDocs);
    if (ps + ph === 0) continue;
    const p = ps / (ps + ph);
    const n = sc + hc;
    const f = (0.5 + n * p) / (1 + n); // Robinson smoothing, s = 1, x = 0.5
    probs.push(Math.min(0.99, Math.max(0.01, f)));
  }
  if (probs.length < 3) return { probability: 0.5, confidence: 0 };
  probs.sort((a, b) => Math.abs(b - 0.5) - Math.abs(a - 0.5));
  const top = probs.slice(0, 25);
  let lnSpam = 0;
  let lnHam = 0;
  for (const f of top) {
    lnSpam += Math.log(1 - f);
    lnHam += Math.log(f);
  }
  const S = 1 - chi2Q(-2 * lnSpam, 2 * top.length);
  const H = 1 - chi2Q(-2 * lnHam, 2 * top.length);
  const probability = (S - H + 1) / 2;
  const confidence = Math.min(1, Math.min(model.spamDocs, model.hamDocs) / 40) * Math.min(1, top.length / 10);
  return { probability, confidence };
}

/* ───────────────────────── Heuristics ───────────────────────── */

const SPAM_PHRASES = [
  'you won', 'you have won', "you've won", 'you are a winner', 'dear winner', 'claim now', 'claim your prize', 'claim your reward',
  'wire transfer', 'wire a small', 'processing fee', '100% free', 'act now', 'limited time offer', 'no credit card required',
  'click here immediately', 'risk-free', 'risk free', 'double your', 'earn money fast', 'work from home', 'lottery', 'inheritance',
  'unclaimed funds', 'beneficiary', 'urgent response', 'free iphone', 'crypto giveaway', 'bitcoin investment', 'guaranteed income',
  'verify your account immediately', 'your account has been suspended', 'viagra', 'cialis', 'casino bonus', 'miracle cure',
  'lose weight fast', 'million dollars', 'nigerian prince', 'congratulations you', 'selected as a winner', 'exclusive deal just for you',
];

const SUSPICIOUS_TLDS = new Set([
  '.biz', '.top', '.xyz', '.click', '.loan', '.work', '.gq', '.tk', '.ml', '.cf', '.ga', '.icu', '.buzz', '.rest', '.monster', '.cam',
  '.fit', '.country', '.stream', '.download', '.racing', '.win', '.bid', '.date', '.review', '.party', '.trade', '.science', '.men',
  '.kim', '.cyou', '.sbs', '.bond', '.quest', '.lol', '.mom', '.zip', '.mov',
]);

const BRANDS = ['paypal', 'apple', 'amazon', 'microsoft', 'netflix', 'google', 'facebook', 'instagram', 'dhl', 'fedex', 'ups', 'wells fargo', 'chase', 'bank of america', 'irs', 'hmrc', 'docusign', 'dropbox', 'office 365', 'outlook'];

export interface HeuristicResult {
  score: number;
  points: number;
  reasons: string[];
}

export function heuristicScore(meta: StoredMeta, body: string, html: string | null): HeuristicResult {
  let points = 0;
  const reasons: string[] = [];
  const add = (p: number, reason: string) => {
    points += p;
    reasons.push(reason);
  };
  const subject = meta.subject ?? '';
  const from = meta.from ?? { name: '', address: '' };
  const fromDomain = domainOfAddress(from.address ?? '');
  const headers = meta.headers ?? {};
  const text = `${subject}\n${body}`.slice(0, 30_000);

  // ALL CAPS subject
  const letters = subject.replace(/[^A-Za-z]/g, '');
  const capsWords = subject.split(/\s+/).filter((w) => w.length >= 3 && /^[A-Z!$]+$/.test(w.replace(/[^A-Za-z!$]/g, '')) && /[A-Z]{3,}/.test(w));
  if (letters.length >= 8 && (letters.replace(/[^A-Z]/g, '').length / letters.length > 0.7 || capsWords.length >= 3)) add(1.0, 'all-caps subject');
  else if (capsWords.length >= 2) add(0.5, 'shouting words in subject');

  // Exclamation marks
  if (/!{3,}/.test(subject) || (subject.match(/!/g)?.length ?? 0) >= 3) add(0.8, 'excessive !!! in subject');
  if ((body.match(/!{2,}/g)?.length ?? 0) >= 2) add(0.4, 'excessive !!! in body');

  // Known spam phrases
  const phraseHits = keywordHits(text, SPAM_PHRASES);
  if (phraseHits > 0) add(Math.min(3.2, phraseHits * 0.8), `${phraseHits} spam phrase(s)`);

  // Suspicious TLD
  const tld = tldOf(fromDomain);
  if (SUSPICIOUS_TLDS.has(tld)) add(1.2, `suspicious TLD ${tld}`);

  // Display-name / address mismatch
  const name = (from.name ?? '').toLowerCase();
  const nameEmail = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.exec(name)?.[0];
  if (nameEmail && nameEmail !== (from.address ?? '').toLowerCase()) add(1.2, 'display name contains a different address');
  else {
    const brand = BRANDS.find((b) => name.includes(b));
    if (brand && !fromDomain.replace(/[^a-z]/g, '').includes(brand.replace(/[^a-z]/g, ''))) add(1.2, `display name impersonates ${brand}`);
  }

  // Links
  const source = html ?? body;
  const links = source.match(/https?:\/\//gi)?.length ?? 0;
  if (links > 30) add(0.8, 'very many links');
  else if (links > 15) add(0.5, 'many links');
  if (/https?:\/\/\d{1,3}(\.\d{1,3}){3}/.test(source)) add(0.8, 'links to raw IP address');

  // Authentication results
  const auth = `${headers['authentication-results'] ?? ''} ${headers['arc-authentication-results'] ?? ''} ${headers['received-spf'] ?? ''}`.toLowerCase();
  if (/\bspf=(fail|softfail)\b|^\s*(fail|softfail)\b/.test(auth)) add(0.8, 'SPF fail');
  if (/\bdkim=fail\b/.test(auth)) add(1.0, 'DKIM fail');
  if (/\bdmarc=fail\b/.test(auth)) add(1.5, 'DMARC fail');

  // Missing Message-ID
  if (!meta.messageId) add(0.6, 'missing Message-ID');

  // Reply-To domain differs from From domain
  const replyDomain = meta.replyTo?.[0]?.address ? domainOfAddress(meta.replyTo[0].address) : '';
  if (replyDomain && fromDomain && registrableDomain(replyDomain) !== registrableDomain(fromDomain)) add(0.6, 'reply-to domain differs');

  // Money bait / urgency
  if (/\$\s?\d{1,3}(,\d{3}){2,}|\b\d+(\.\d+)?\s?million\b/i.test(text)) add(0.6, 'large money amounts');
  if (keywordHits(text, ['urgent', 'immediately', 'act now', 'expires today', 'final notice']) >= 2) add(0.4, 'urgency language');

  const score = 1 - Math.exp(-points / 2.2);
  return { score, points, reasons };
}

/* ───────────────────────── Combined ───────────────────────── */

export const SPAM_THRESHOLDS: Record<UserSettings['spam']['sensitivity'], number> = { low: 0.85, medium: 0.7, high: 0.55 };

export function spamScore(userId: string, meta: StoredMeta, body: string, html: string | null): { score: number; reasons: string[] } {
  const heur = heuristicScore(meta, body, html);
  const model = loadModel(userId);
  const tokens = tokenize({ subject: meta.subject ?? '', body, fromAddress: meta.from?.address ?? '' });
  const bayes = bayesScore(model, tokens);
  const wb = 0.6 * bayes.confidence;
  let score = wb * bayes.probability + (1 - wb) * heur.score;
  // Strong heuristic evidence is not overruled by a lukewarm model, and vice versa.
  if (heur.score >= 0.9) score = Math.max(score, heur.score * 0.95);
  if (bayes.confidence >= 0.8 && bayes.probability >= 0.98) score = Math.max(score, 0.9);
  const reasons = [...heur.reasons];
  if (wb > 0) reasons.push(`bayes ${bayes.probability.toFixed(2)} (weight ${wb.toFixed(2)})`);
  return { score: Math.round(Math.min(1, Math.max(0, score)) * 1000) / 1000, reasons };
}

/* ───────────────────────── Training ───────────────────────── */

interface TrainRow {
  id: string;
  meta_enc: string;
  body_enc: string | null;
}

export function trainMessages(userId: string, rows: TrainRow[], isSpam: boolean, extract: (row: TrainRow) => { meta: StoredMeta; body: string }) {
  if (rows.length === 0) return;
  const model = loadModel(userId);
  const label: 0 | 1 = isSpam ? 1 : 0;
  for (const row of rows) {
    const prev = model.trained[row.id];
    if (prev === label) continue;
    const { meta, body } = extract(row);
    const tokens = tokenize({ subject: meta.subject ?? '', body, fromAddress: meta.from?.address ?? '' });
    if (prev !== undefined) applyTokens(model, tokens, prev === 1, -1);
    applyTokens(model, tokens, isSpam, 1);
    delete model.trained[row.id];
    model.trained[row.id] = label;
  }
  const keys = Object.keys(model.trained);
  if (keys.length > MAX_TRAINED) for (const k of keys.slice(0, keys.length - MAX_TRAINED)) delete model.trained[k];
  prune(model);
  saveModel(userId, model);
}

export function setSpamFlags(userId: string, ids: string[], isSpam: boolean) {
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    db.prepare(`UPDATE messages SET is_spam = ?, spam_score = ? WHERE user_id = ? AND id IN (${placeholders(chunk.length)})`).run(
      isSpam ? 1 : 0,
      isSpam ? 1 : 0,
      userId,
      ...chunk,
    );
  }
}
