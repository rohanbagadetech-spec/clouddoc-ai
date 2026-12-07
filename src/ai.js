// Talks to our own /api/chat function, which holds the Groq key on the server.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function chat(messages, { json = false, retries = 4, onWait } = {}) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, json }),
    });
    const data = await r.json().catch(() => ({}));
    // Free-tier rate limit: wait the time Groq asked for, then try again.
    if (r.status === 429 && attempt < retries) {
      const secs = Math.min(Math.max(Number(data.retryAfter) || 10, 3), 30);
      if (onWait) onWait(secs);
      await sleep(secs * 1000);
      continue;
    }
    if (!r.ok) throw new Error(data.error || `AI request failed (${r.status})`);
    if (!json) return data.content;
    return parseJson(data.content);
  }
}

export function parseJson(text) {
  const raw = String(text || '').replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error('AI returned invalid JSON');
  }
}

// The slice of a document's text we send as context.
export const excerpt = (text, max = 14000) =>
  !text ? '' : text.length > max ? `${text.slice(0, max)}\n...[truncated]` : text;

// For summaries: a long document is sampled evenly from start to end, so the
// summary covers the whole file instead of only its first few pages.
export function sampleText(text, max = 11000) {
  const clean = String(text || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length <= max) return clean;
  const parts = 8;
  const each = Math.floor((max - parts * 20) / parts);
  const step = Math.floor(clean.length / parts);
  const out = [];
  for (let i = 0; i < parts; i++) {
    let start = i * step;
    // begin at a line or sentence boundary when one is close
    const nl = clean.indexOf('\n', start);
    if (i > 0 && nl !== -1 && nl - start < 300) start = nl + 1;
    out.push(clean.slice(start, start + each).trim());
  }
  return out.join('\n[...]\n');
}
