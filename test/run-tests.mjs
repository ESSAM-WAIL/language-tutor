/* Pingo personal PWA — smoke + round-trip tests (jsdom, mocked Groq).
 * Run: node test/run-tests.mjs
 * Serves the project dir over a tiny local HTTP server, loads index.html in
 * jsdom with a mocked fetch, drives the UI, and asserts the full flow.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from '/tmp/pingo-test/node_modules/jsdom/lib/api.js'; // local QA dep (not part of the app)

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };

let failures = 0;
function check(name, cond, extra) {
  if (cond) console.log('  PASS  ' + name);
  else { failures++; console.log('  FAIL  ' + name + (extra ? ' — ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- tiny static server ---------- */
const server = http.createServer((req, res) => {
  const p = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
  const file = path.join(DIR, decodeURIComponent(p));
  if (!file.startsWith(DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

/* ---------- mocked Groq ---------- */
const groqCalls = [];
let fail120bOnce = false;
function mockFetch(url, opts) {
  const body = JSON.parse(opts.body);
  groqCalls.push({ url, model: body.model, hasResponseFormat: 'response_format' in body, maxTokens: body.max_tokens, headers: opts.headers });
  if (fail120bOnce && body.model === 'openai/gpt-oss-120b') {
    return Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve(JSON.stringify({ error: { message: 'model_not_found' } })) });
  }
  const isGreeting = /Start the conversation/.test(body.messages[body.messages.length - 1].content);
  const sysPrompt = body.messages[0].content || '';
  const greetText = /German/.test(sysPrompt)
    ? 'Hallo! Ich bin Pingo. Wie geht es dir heute?'
    : 'Ciao! Sono Pingo. Come stai oggi?';
  const reply = isGreeting
    ? { reply: greetText, correction: null, better: null }
    : { reply: 'Bravo! Allora, cosa ti piace fare nel tempo libero?', correction: '«io andare» خطأ — الفعل الصحيح «io vado» (أنا أذهب).', better: 'Io vado all’università ogni giorno.' };
  return Promise.resolve({
    ok: true, status: 200,
    text: () => Promise.resolve(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }))
  });
}

/* ---------- load page in jsdom ---------- */
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push('jsdomError: ' + (e.detail || e.message || e)));
vc.on('error', (m) => errors.push('console.error: ' + m));

const dom = await JSDOM.fromURL(`http://127.0.0.1:${PORT}/index.html`, {
  runScripts: 'dangerously',
  resources: 'usable',
  pretendToBeVisual: true,
  virtualConsole: vc,
  beforeParse(window) {
    window.fetch = mockFetch;
    window.scrollTo = function () {}; // jsdom does not implement scrollTo
    window.speechSynthesis = { speak() {}, cancel() {}, getVoices: () => [] };
    // SpeechRecognition intentionally left undefined -> voice fallback path
  }
});
const { window } = dom;
const { document } = window;
await new Promise((r) => { if (document.readyState === 'complete') r(); else window.addEventListener('load', r); });
await sleep(300);

console.log('== 1. Home renders ==');
check('5 language cards', document.querySelectorAll('.lang-card').length === 5, 'got ' + document.querySelectorAll('.lang-card').length);
check('8 scenario chips', document.querySelectorAll('.scenario-chip').length === 8, 'got ' + document.querySelectorAll('.scenario-chip').length);
check('3 level buttons', document.querySelectorAll('.seg-btn').length === 3);
check('bottom nav has 4 tabs', document.querySelectorAll('.nav-btn').length === 4);
check('Pingo namespace exposed', !!window.Pingo);

console.log('== 2. Pure logic ==');
const P = window.Pingo;
check('parse JSON reply', P.parseTutorReply('{"reply":"Ciao","correction":"x","better":"y"}').reply === 'Ciao');
check('parse JSON-in-prose', P.parseTutorReply('Sure! {"reply":"Ciao","correction":null,"better":null} done').reply === 'Ciao');
check('parse fenced JSON', P.parseTutorReply('```json\n{"reply":"Ciao","correction":null,"better":null}\n```').reply === 'Ciao');
check('parse plain text fallback', P.parseTutorReply('Ciao, come stai?').reply === 'Ciao, come stai?' && P.parseTutorReply('Ciao').correction === null);
check('system prompt mentions Italian + beginner + café', (() => {
  const s = P.buildSystemPrompt({ language: 'it', level: 'beginner', scenario: 'cafe' });
  return /Italian/.test(s) && /beginner/.test(s) && /caf/.test(s) && /"reply"/.test(s);
})());
check('streak counts consecutive days', (() => {
  const today = new Date(); const d = (n) => { const x = new Date(today); x.setDate(x.getDate() - n); return P.todayKey(x); };
  const days = {}; days[d(0)] = { messages: 2 }; days[d(1)] = { messages: 1 }; days[d(2)] = { messages: 3 };
  return P.computeStreak(days) === 3;
})());
check('streak breaks on a gap', (() => {
  const today = new Date(); const d = (n) => { const x = new Date(today); x.setDate(x.getDate() - n); return P.todayKey(x); };
  const days = {}; days[d(0)] = { messages: 1 }; days[d(2)] = { messages: 1 };
  return P.computeStreak(days) === 1;
})());

console.log('== 3. Groq client: request shape + 404 fallback ==');
fail120bOnce = true;
const msgs = P.buildMessages({ language: 'it', level: 'beginner', scenario: 'cafe' }, [], 'Ciao');
const res = await P.groqChat('test_key_abc_xyz', msgs, mockFetch);
check('404 on 120b falls back to 20b', res.model === 'openai/gpt-oss-20b' && groqCalls.some((c) => c.model === 'openai/gpt-oss-120b') && groqCalls.some((c) => c.model === 'openai/gpt-oss-20b'));
check('no forced response_format', groqCalls.every((c) => c.hasResponseFormat === false));
check('max_tokens is 2000', groqCalls.every((c) => c.maxTokens === 2000));
check('Authorization header sent', groqCalls.every((c) => c.headers.Authorization === 'Bearer test_key_abc_xyz'));
fail120bOnce = false;
groqCalls.length = 0;

console.log('== 4. Settings: save key ==');
document.querySelector('[data-screen="settings"]').click();
await sleep(100);
document.getElementById('groq-key-input').value = 'test_key_abc_xyz';
document.getElementById('btn-save-key').click();
await sleep(100);
check('key status shows saved', /مدخل/.test(document.getElementById('key-status').textContent));
check('key stored in localStorage', JSON.parse(window.localStorage.getItem('pingo.settings.v1')).groqKey === 'test_key_abc_xyz');

console.log('== 5. Chat round-trip (mocked Groq) ==');
document.querySelector('[data-screen="home"]').click();
await sleep(100);
// pick German + university scenario to prove selection flows through
document.querySelectorAll('.lang-card')[1].click(); // de
await sleep(50);
document.querySelectorAll('.scenario-chip')[2].click(); // university
await sleep(50);
document.getElementById('btn-start-chat').click();
await sleep(600);
let tutors = document.querySelectorAll('.msg.tutor');
check('greeting arrived from mocked Groq', tutors.length >= 1, 'tutors=' + tutors.length);
check('greeting is in the target language (German)', tutors.length > 0 && /Hallo|Guten/.test(tutors[0].textContent), tutors[0] ? tutors[0].textContent : 'none');
// switch back to Italian for the correction test
document.getElementById('btn-chat-back').click();
await sleep(100);
document.querySelectorAll('.lang-card')[0].click(); // it
await sleep(50);
document.getElementById('btn-start-chat').click();
await sleep(600);
document.getElementById('chat-input').value = 'Io sono studente, io andare a università';
document.getElementById('btn-send').click();
await sleep(800);
const corrections = document.querySelectorAll('.correction');
check('correction card appears under tutor reply', corrections.length >= 1, 'corrections=' + corrections.length);
check('correction is in Arabic', corrections.length > 0 && /خطأ/.test(corrections[0].textContent));
check('better phrasing shown', corrections.length > 0 && /قولها كده أحسن/.test(corrections[0].textContent));
const prog = JSON.parse(window.localStorage.getItem('pingo.progress.v1'));
check('progress: messages counted', prog.it && prog.it.totalMessages >= 1, JSON.stringify(prog.it || null));
check('progress: corrections counted', prog.it && prog.it.totalCorrections >= 1);
check('chat history persisted', (() => { const c = JSON.parse(window.localStorage.getItem('pingo.chats.v1')); return c.it && c.it.messages.length >= 3; })());

console.log('== 6. Plan screen renders ==');
document.querySelector('[data-screen="plan"]').click();
await sleep(150);
check('week chart has 7 bars', document.querySelectorAll('.week-bar').length === 7);
check('per-language rows rendered', document.querySelectorAll('.plan-lang').length === 5);

console.log('== 7. Voice fallback (no SpeechRecognition in jsdom) ==');
check('mic hidden when SR unsupported', document.getElementById('btn-mic').style.display === 'none' || document.getElementById('voice-warning').hidden === false);

console.log('== 8. Console errors ==');
check('zero jsdom/console errors during the whole flow', errors.length === 0, errors.slice(0, 3).join(' | '));

console.log('\n' + (failures === 0 ? 'ALL TESTS PASSED' : failures + ' TEST(S) FAILED'));
server.close();
window.close();
process.exit(failures === 0 ? 0 : 1);
