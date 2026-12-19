/**
 * A stand-in for translation-service (same REST contract: /health, /languages, POST /translate) for e2e
 * runs where the dev service cannot reach its unofficial Google endpoint (it answers 302 to a "sorry" page
 * once Google rate-limits the machine). It "translates" each line by putting a word in the target
 * language's script in front ("תרגום:" for Hebrew, "ترجمة:" for Arabic, "[xx]" otherwise), keeping one
 * line per line, so the timed-lines path, the right-to-left caption files and the line fixes are tested
 * exactly as with the real service. Languages are the real service's list (the registry check's saved copy).
 *
 *   PORT=15604 AI_SERVICE_SECRET=... node e2e/support/fake-translation-service.cjs
 */
const http = require('node:http');
const path = require('node:path');

const codes = require(path.join(__dirname, '../../backend/src/utils/languages/__checks__/fixtures/google-languages.json')).languages;
const secret = process.env.AI_SERVICE_SECRET || '';
const WORD = { he: 'תרגום:', ar: 'ترجمة:' };

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { status: 'ok', service: 'translation-service (e2e stand-in)' });
  if (req.method === 'GET' && req.url === '/languages') return send(res, 200, { languages: codes.map((code) => ({ code, name: code })), count: codes.length });
  if (req.method !== 'POST' || req.url !== '/translate') return send(res, 404, { error: 'not found' });
  if (secret && req.headers['x-cue-service-secret'] !== secret) return send(res, 401, { error: 'unauthorised' });
  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 1_000_000) req.destroy(); });
  req.on('end', () => {
    let data;
    try { data = JSON.parse(raw); } catch { return send(res, 400, { error: 'Could not parse JSON data' }); }
    const target = String(data.targetLanguage || '');
    if (!codes.includes(target) || typeof data.text !== 'string') return send(res, 400, { error: 'Language not supported' });
    const word = WORD[target] || `[${target}]`;
    const translatedText = data.text.split('\n').map((line) => (line.trim() ? `${word} ${line}` : line)).join('\n');
    return send(res, 200, { translatedText, sourceLanguage: data.sourceLanguage || 'auto', targetLanguage: target });
  });
}).listen(Number(process.env.PORT || 15604), '127.0.0.1');
