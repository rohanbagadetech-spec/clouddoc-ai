// Vercel serverless function: the only place the Groq key lives.
// Set GROQ_API_KEY in Vercel > Project > Settings > Environment Variables.
//
// Groq's free tier allows only ~8,000 tokens per minute per model, so one long
// document can use up the whole minute. When a model is rate-limited we try the
// next one (each model has its own limit), and only then report a 429 with the
// number of seconds the browser should wait before retrying.
const MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'];
const MAX_BODY_CHARS = 60000;

const retrySeconds = (msg) => {
  const m = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(msg || '');
  return m ? Math.ceil(Number(m[1] || 0) * 60 + Number(m[2])) : 10;
};

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST' });
  }
  const key = process.env.GROQ_API_KEY;
  if (!key) return res.status(500).json({ error: 'AI is not configured yet: add GROQ_API_KEY in Vercel > Settings > Environment Variables, then redeploy' });

  const { messages, json } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ error: 'messages is required' });
  }
  const size = messages.reduce((n, m) => n + String(m.content || '').length, 0);
  if (size > MAX_BODY_CHARS) return res.status(413).json({ error: 'Request too large' });

  let lastError = 'Groq request failed';
  let wait = 10;
  for (const model of MODELS) {
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: messages.map((m) => ({ role: m.role, content: String(m.content) })),
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) {
        return res.status(200).json({ content: data.choices?.[0]?.message?.content || '', model });
      }
      lastError = data?.error?.message || `Groq request failed (${r.status})`;
      // Rate limit, overload or a model that can't do this request: try the next model.
      if (r.status === 429) { wait = Math.min(wait, retrySeconds(lastError)); continue; }
      if (r.status >= 500 || r.status === 400 || r.status === 404) continue;
      return res.status(r.status).json({ error: lastError });
    } catch (err) {
      lastError = 'Could not reach Groq';
    }
  }
  if (/rate limit/i.test(lastError)) {
    return res.status(429).json({ error: 'The AI is busy (free-tier rate limit). Retrying shortly.', retryAfter: wait });
  }
  return res.status(502).json({ error: lastError });
};
