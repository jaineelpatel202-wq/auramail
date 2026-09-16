/**
 * OWNER: Agent B. Deterministic, fast mail categorizer (score per category, highest wins).
 */
import type { MailCategory } from '@shared/types';
import type { StoredMeta } from '../store';
import { domainOfAddress, isNoReplyAddress, isWebmailDomain, keywordHits, registrableDomain } from './text';

export interface CategorizeInput {
  meta: StoredMeta;
  body: string;
  /** Email addresses of the user's accounts (to detect same-company mail) */
  accountEmails: string[];
  accountEmail?: string;
}

const SOCIAL_DOMAINS = [
  'linkedin.com', 'facebook.com', 'facebookmail.com', 'twitter.com', 'x.com', 'instagram.com', 'tiktok.com', 'pinterest.com',
  'snapchat.com', 'tumblr.com', 'quora.com', 'meetup.com', 'nextdoor.com', 'whatsapp.com', 'messenger.com', 'threads.net',
  'mastodon.social', 'bsky.app', 'youtube.com', 'vk.com', 'xing.com', 'strava.com', 'goodreads.com', 'flickr.com', 'discord.com',
];

const UPDATE_DOMAINS = [
  'github.com', 'gitlab.com', 'bitbucket.org', 'atlassian.net', 'atlassian.com', 'jira.com', 'slack.com', 'notion.so', 'trello.com',
  'asana.com', 'linear.app', 'figma.com', 'vercel.com', 'netlify.com', 'heroku.com', 'circleci.com', 'sentry.io', 'datadoghq.com',
  'pagerduty.com', 'statuspage.io', 'zoom.us', 'calendly.com', 'dropbox.com', 'docusign.net', 'google.com', 'accounts.google.com',
  'microsoft.com', 'apple.com', 'id.apple.com', 'amazonaws.com', 'digitalocean.com', 'cloudflare.com', 'npmjs.com', 'docker.com',
];

const FORUM_DOMAINS = ['googlegroups.com', 'groups.io', 'discourse.org', 'discoursemail.com', 'freelists.org', 'mailman.org', 'lists.sourceforge.net', 'reddit.com', 'redditmail.com', 'stackexchange.com', 'stackoverflow.email'];

const TRAVEL_DOMAINS = [
  'booking.com', 'airbnb.com', 'expedia.com', 'hotels.com', 'kayak.com', 'skyscanner.net', 'tripadvisor.com', 'trivago.com', 'agoda.com',
  'uber.com', 'lyft.com', 'ryanair.com', 'easyjet.com', 'lufthansa.com', 'britishairways.com', 'ba.com', 'delta.com', 'united.com',
  'aa.com', 'emirates.com', 'qatarairways.com', 'klm.com', 'airfrance.com', 'southwest.com', 'jetblue.com', 'trainline.com', 'amtrak.com',
  'eurostar.com', 'hertz.com', 'avis.com', 'sixt.com', 'marriott.com', 'hilton.com', 'ihg.com', 'hyatt.com', 'accor.com',
];

const FINANCE_DOMAINS = ['paypal.com', 'stripe.com', 'wise.com', 'revolut.com', 'venmo.com', 'squareup.com', 'intuit.com', 'quickbooks.com', 'xero.com', 'coinbase.com', 'americanexpress.com', 'chase.com', 'wellsfargo.com', 'bankofamerica.com', 'citi.com', 'hsbc.com', 'barclays.co.uk', 'monzo.com'];

const TRAVEL_WORDS = ['flight', 'flights', 'boarding pass', 'boarding', 'itinerary', 'booking reference', 'booking confirmation', 'reservation', 'hotel', 'check-in', 'check in', 'departure', 'departs', 'arrival', 'e-ticket', 'airline', 'airport', 'terminal', 'gate', 'pnr', 'car rental', 'train', 'layover', 'baggage', 'seat'];
const FINANCE_WORDS = ['invoice', 'receipt', 'payment', 'paid', 'statement', 'bank', 'banking', 'billing', 'transaction', 'refund', 'amount due', 'balance', 'direct debit', 'wire', 'credit card', 'debit card', 'tax', 'payroll', 'remittance', 'purchase order', 'subscription renewal', 'overdue'];
const UPDATE_WORDS = ['notification', 'alert', 'reminder', 'security alert', 'password reset', 'verify your email', 'verification code', 'sign-in', 'new login', 'pull request', 'merged', 'build failed', 'deployment', 'commented on', 'assigned to you', 'mentioned you', 'requested your review', 'has shipped', 'order shipped', 'delivered', 'status update', 'terms of service', 'privacy policy update'];
const PROMO_WORDS = ['sale', 'discount', '% off', 'deal', 'deals', 'offer', 'coupon', 'promo', 'promotion', 'shop now', 'buy now', 'free shipping', 'limited time', 'exclusive', 'newsletter', 'save', 'savings', 'clearance', 'black friday', 'cyber monday', 'new arrivals', 'best sellers', 'last chance', 'unsubscribe', 'act now', 'free'];
const WORK_WORDS = ['meeting', 'agenda', 'project', 'contract', 'proposal', 'deadline', 'statement of work', 'sow', 'budget', 'quarterly', 'kickoff', 'kick-off', 'review', 'spec', 'roadmap', 'client', 'stakeholder', 'deliverable', 'milestone', 'sprint', 'standup', 'partnership', 'renewal', 'sla', 'onboarding', 'action items', 'minutes', 'presentation', 'report', 'call', 'schedule', 'sign', 'team', 'q1', 'q2', 'q3', 'q4', 'invoice approval', 'hiring', 'interview', 'signed', 'working together', 'follow up', 'next steps'];
const PERSONAL_WORDS = ['hi', 'hey', 'hello', 'lunch', 'dinner', 'weekend', 'birthday', 'family', 'love', 'miss you', 'party', 'thanks', 'cheers', 'catch up', 'drinks', 'coffee', 'holiday', 'vacation', 'kids', 'mom', 'dad'];

const ORDER: MailCategory[] = ['social', 'travel', 'finance', 'updates', 'forums', 'promotions', 'work', 'personal'];
const THRESHOLD = 3;

function domainIn(domain: string, list: string[]): boolean {
  return list.some((d) => domain === d || domain.endsWith('.' + d));
}

const CURRENCY = /(?:[$€£¥₹]\s?\d[\d,]*(?:\.\d{2})?|\b\d[\d,]*(?:\.\d{2})?\s?(?:usd|eur|gbp|inr|aud|cad|chf)\b)/i;

export function categorize(input: CategorizeInput): MailCategory {
  const { meta } = input;
  const headers = meta.headers ?? {};
  const from = meta.from?.address?.toLowerCase() ?? '';
  const domain = domainOfAddress(from);
  const regDomain = registrableDomain(domain);
  const subject = meta.subject ?? '';
  const body = input.body.slice(0, 8_000);
  const text = `${subject}\n${body}`;
  const listId = headers['list-id'];
  const listUnsub = headers['list-unsubscribe'];
  const precedence = (headers['precedence'] ?? '').toLowerCase();
  const autoSubmitted = (headers['auto-submitted'] ?? '').toLowerCase();
  const noReply = isNoReplyAddress(from);

  const score: Record<MailCategory, number> = { primary: 0, social: 0, travel: 0, finance: 0, updates: 0, forums: 0, promotions: 0, work: 0, personal: 0 };

  /* social */
  if (domainIn(domain, SOCIAL_DOMAINS)) score.social += 6;

  /* travel */
  if (domainIn(domain, TRAVEL_DOMAINS)) score.travel += 3;
  if (keywordHits(subject, TRAVEL_WORDS) > 0) score.travel += 3;
  score.travel += Math.min(4, keywordHits(body, TRAVEL_WORDS));

  /* finance */
  if (domainIn(domain, FINANCE_DOMAINS) || /\bbank|banking|finance|billing|invoice|payments?\b/.test(domain)) score.finance += 2;
  const subjectForFinance = subject.replace(/statement of work/gi, '');
  const bodyForFinance = body.replace(/statement of work/gi, '');
  if (keywordHits(subjectForFinance, FINANCE_WORDS) > 0) score.finance += 3;
  score.finance += Math.min(4, keywordHits(bodyForFinance, FINANCE_WORDS));
  if (CURRENCY.test(text)) score.finance += 1.5;

  /* updates */
  if (domainIn(domain, UPDATE_DOMAINS)) score.updates += 5;
  if (noReply) score.updates += 2;
  if (autoSubmitted && autoSubmitted !== 'no') score.updates += 1.5;
  score.updates += Math.min(3, keywordHits(text, UPDATE_WORDS));
  if (/\b(pr|issue|ticket)\s*#\d+/i.test(subject)) score.updates += 1;

  /* forums */
  if (domainIn(domain, FORUM_DOMAINS)) score.forums += 4;
  if (listId && !domainIn(domain, UPDATE_DOMAINS) && !domainIn(domain, SOCIAL_DOMAINS)) score.forums += 3;
  if (listId && /^\s*\[[^\]]{2,40}\]/.test(subject)) score.forums += 1;
  if (headers['list-post']) score.forums += 1;

  /* promotions */
  if (listUnsub) score.promotions += 1.5;
  if (precedence === 'bulk' || precedence === 'list' || precedence === 'junk') score.promotions += 1.5;
  score.promotions += Math.min(5, keywordHits(text, PROMO_WORDS));
  if (/\d{1,2}\s?%\s?off/i.test(subject)) score.promotions += 2;

  /* work */
  const ownDomains = new Set(input.accountEmails.map((e) => registrableDomain(domainOfAddress(e))).filter((d) => d && !isWebmailDomain(d)));
  if (regDomain && ownDomains.has(regDomain) && !noReply) score.work += 3;
  if (!noReply && !listUnsub && !listId) score.work += Math.min(4, keywordHits(text, WORK_WORDS));

  /* personal */
  if (isWebmailDomain(domain) && !listUnsub && !listId && !noReply) {
    score.personal += 2 + Math.min(3, keywordHits(body.slice(0, 2000), PERSONAL_WORDS));
  }

  // Bulk senders are never "work"/"personal"
  if (listUnsub || precedence === 'bulk') {
    score.work = Math.min(score.work, 1);
    score.personal = 0;
  }

  let best: MailCategory = 'primary';
  let bestScore = THRESHOLD - 0.001;
  for (const c of ORDER) {
    if (score[c] > bestScore) {
      best = c;
      bestScore = score[c];
    }
  }
  return best;
}

