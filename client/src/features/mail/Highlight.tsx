import { Fragment, useMemo } from 'react';

const OPERATOR = /\b(from|to|subject|has|is|in|before|after):("[^"]*"|\S*)/gi;

/** Plain search terms from a query string (operators removed, quoted phrases kept together). */
export function searchTerms(q: string): string[] {
  const terms: string[] = [];
  const subjectOrFrom = [...q.matchAll(/\b(?:from|to|subject):("([^"]*)"|(\S+))/gi)].map((m) => m[2] ?? m[3]).filter(Boolean) as string[];
  const rest = q.replace(OPERATOR, ' ');
  for (const m of rest.matchAll(/"([^"]+)"|(\S+)/g)) {
    const t = (m[1] ?? m[2] ?? '').trim();
    if (t.length >= 2) terms.push(t);
  }
  for (const t of subjectOrFrom) if (t.length >= 2) terms.push(t);
  return [...new Set(terms)];
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function Highlight({ text, terms }: { text: string; terms?: string[] }) {
  const parts = useMemo(() => {
    if (!terms?.length || !text) return null;
    const re = new RegExp(`(${terms.map(escapeRegex).sort((a, b) => b.length - a.length).join('|')})`, 'gi');
    return text.split(re);
  }, [text, terms]);
  if (!parts) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-[4px] bg-accent-soft px-0.5 text-fg [box-decoration-break:clone]">
            {p}
          </mark>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}
