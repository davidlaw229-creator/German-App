// End-to-end check in headless Chromium with a fake microphone and a fake Gemini server.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const KEY = 'AIzaSyE2EFAKEKEY_0000000000000000000000';
const base = process.argv[2] ?? 'http://localhost:4173/';
const log = [];
const fail = (m) => { console.error('FAIL:', m); process.exitCode = 1; };
const ok = (m) => console.log('ok -', m);

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['microphone'] });
const page = await ctx.newPage();
page.on('console', (m) => log.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => fail(`page error: ${e.message}`));
const requests = [];
page.on('request', (r) => requests.push(r.url()));
await page.clock.install();

let tokenCalls = 0;
await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
  const req = route.request();
  if (req.headers()['x-goog-api-key'] !== KEY) fail('token request without key header');
  if (req.url().includes(KEY)) fail('key in token URL');
  tokenCalls++;
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: `auth_tokens/t${tokenCalls}` }) });
});

const sockets = [];
await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
  const s = { ws, url: ws.url(), sent: [] };
  sockets.push(s);
  ws.onMessage((m) => {
    const msg = JSON.parse(m);
    s.sent.push(msg);
    if (msg.setup) ws.send(JSON.stringify({ setupComplete: {} }));
  });
});

await page.goto(base);
await page.screenshot({ path: 'e2e/01-first-run.png' });
(await page.textContent('.clock')) === '10:00' && !(await page.textContent('#app')).includes('Short lesson') ? ok('every lesson is 10 minutes, no length choice') : fail('lesson length');

// Settings: save key
await page.click('text=Settings');
await page.fill('input[type=password]', KEY);
await page.click('text=Save key');
const stored = await page.evaluate(() => localStorage.getItem('gt.apiKey'));
stored === KEY ? ok('key saved in localStorage') : fail('key not saved');
await page.screenshot({ path: 'e2e/02-settings.png', fullPage: true });

// Lesson
await page.click('nav >> text=Lesson');
await page.waitForTimeout(1100);
await page.click('button.big:has-text("Start")');
await page.waitForFunction(() => document.querySelector('button.big.stop')?.textContent === 'End', null, { timeout: 5000 });
ok('lesson started');
for (let i = 0; i < 50 && !sockets[0]?.sent.some((m) => m.realtimeInput?.text); i++) await page.waitForTimeout(100);
if (!sockets[0]) { console.log(log.join('\n')); console.log(await page.textContent('.msg')); }
const s1 = sockets[0];
const setup = s1.sent[0].setup;
setup.model === 'models/gemini-3.8-live' ? ok('model from config') : fail(`model ${setup.model}`);
!JSON.stringify(setup).includes('languageCode') ? ok('no language code') : fail('language code set');
setup.systemInstruction.parts[0].text.includes("You are David's German tutor") ? ok('tutor prompt sent') : fail('prompt');
setup.systemInstruction.parts[0].text.includes('There is no history') ? ok('no-history notice') : fail('history notice');
s1.url.includes(KEY) ? fail('key in ws url') : ok('key not in WebSocket URL');
const startText = s1.sent.find((m) => m.realtimeInput?.text)?.realtimeInput.text ?? '';
startText.startsWith('[APP] The lesson starts now with: New material') ? ok('lesson 1 starts with new material') : fail(`start msg: ${startText}`);

// mic audio flows
await page.clock.runFor(1500);
await page.waitForTimeout(800);
s1.sent.some((m) => m.realtimeInput?.audio?.mimeType === 'audio/pcm;rate=16000') ? ok('mic audio streamed at 16 kHz') : fail('no mic audio');

// tutor talks + tool calls
const pcm = Buffer.alloc(4800).toString('base64');
s1.ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: 'How do I say good day? Guten Tag. Was that right?' } } }));
s1.ws.send(JSON.stringify({ serverContent: { outputTranscription: { text: 'Yes — "Guten Tag" means good day. Say it again: Guten Tag.' }, modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm } }] } } }));
s1.ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'a1', name: 'add_item', args: { german: 'Guten Tag', english: 'Good day' } }] } }));
s1.ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'r1', name: 'record_result', args: { item: 'Guten Tag', correct: false, said: 'Guten Dag' } }] } }));
s1.ws.send(JSON.stringify({ serverContent: { turnComplete: true } }));
await page.waitForTimeout(500);
const toolResps = s1.sent.filter((m) => m.toolResponse).map((m) => m.toolResponse.functionResponses[0].id);
toolResps.join() === 'a1,r1' ? ok('tool calls answered') : fail(`tool responses ${toolResps}`);
(await page.textContent('.phrase .de')) === 'Guten Tag' ? ok('big phrase shown') : fail('phrase');
(await page.locator('.line.you').count()) === 1 && (await page.locator('.line.tutor').count()) === 1 ? ok('transcript both sides') : fail('transcript');
const items = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('german-tutor'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => res(q.result); }; }));
items.length === 1 && items[0].wrong === 1 ? ok('item saved with miss') : fail(`items ${JSON.stringify(items)}`);
await page.screenshot({ path: 'e2e/03-lesson.png' });

// button: Slower
await page.click('button[data-action=slower]');
s1.sent.at(-1)?.realtimeInput?.text?.includes('Slower') || s1.sent.some((m) => m.realtimeInput?.text?.includes('Slower')) ? ok('Slower button sent') : fail('slower');

// spoken "next" via lesson_control
s1.ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'n1', name: 'lesson_control', args: { action: 'next' } }] } }));
await page.waitForTimeout(300);
(await page.textContent('.part > span')).startsWith('Role-play') ? ok('spoken Next moves to Role-play') : fail(`part ${await page.textContent('.part > span')}`);

// goAway -> seamless handover with handle
s1.ws.send(JSON.stringify({ sessionResumptionUpdate: { newHandle: 'HANDLE-1', resumable: true } }));
s1.ws.send(JSON.stringify({ goAway: { timeLeft: '5s' } }));
await page.waitForTimeout(800);
const s2 = sockets[1];
s2?.sent[0]?.setup?.sessionResumption?.handle === 'HANDLE-1' ? ok('reconnected with resumption handle') : fail('no handover');
await page.clock.runFor(1000);
await page.waitForTimeout(500);
s2?.sent.some((m) => m.realtimeInput?.audio) ? ok('audio continues on new connection') : fail('audio not on new socket');
(await page.textContent('button.big.stop')) === 'End' ? ok('lesson still running after reconnection') : fail('lesson stopped');

// time: role-play 4 min -> wrap-up message
await page.clock.runFor(4 * 60_000 + 2000);
await page.waitForTimeout(300);
const moved = s2.sent.some((m) => m.realtimeInput?.text?.includes('move on to: Wrap-up'));
moved ? ok('app tells model to move on when time is up') : fail('no time-up message');

// app switch -> pause, saved place
await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
await page.waitForTimeout(500);
(await page.isVisible('button:has-text("Resume")')) ? ok('Resume offered after app switch') : fail('no resume');
await page.screenshot({ path: 'e2e/04-paused.png' });
await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); });
await page.reload();
await page.waitForTimeout(500);
(await page.isVisible('button:has-text("Resume")')) ? ok('Resume offered after reload') : fail('no resume after reload');
await page.click('button:has-text("Resume")');
await page.waitForTimeout(800);
const s3 = sockets.at(-1);
s3.sent[0].setup.sessionResumption?.handle === 'HANDLE-1' ? ok('resume uses saved handle') : fail(`resume setup ${JSON.stringify(s3.sent[0].setup.sessionResumption)}`);
(await page.textContent('.part > span')).startsWith('Wrap-up') ? ok('resumed in the right part') : fail(`part after resume ${await page.textContent('.part > span')}`);

// end lesson
await page.waitForTimeout(1100);
await page.click('button.big.stop');
await page.waitForTimeout(500);
(await page.textContent('.msg')).includes('Lesson saved') ? ok('lesson saved at end') : fail(`end msg ${await page.textContent('.msg')}`);

// Progress page
await page.click('text=Progress');
await page.waitForTimeout(300);
(await page.textContent('main')).includes('Guten Tag') ? ok('progress shows weak item') : fail('progress');
await page.screenshot({ path: 'e2e/05-progress.png', fullPage: true });

// next lesson: missed item is reviewed
await page.click('nav >> text=Lesson');
await page.waitForTimeout(1100);
await page.click('button.big:has-text("Start")');
await page.waitForTimeout(800);
const s4 = sockets.at(-1);
const p2 = s4.sent[0].setup.systemInstruction.parts[0].text;
p2.includes('Items due for review:\n- Guten Tag = good day') ? ok('missed item due in next lesson') : fail('missed item not in review');
const start2 = s4.sent.find((m) => m.realtimeInput?.text)?.realtimeInput.text ?? '';
start2.includes('starts now with: Review') ? ok('lesson 2 starts with review') : fail(start2);

// Moving between screens during a lesson keeps it running
await page.click('nav >> text=Progress');
await page.waitForTimeout(300);
(await page.isVisible('text=Lesson running')) ? ok('Progress opens during a lesson') : fail('progress blocked during lesson');
await page.click('text=Lesson running');
await page.waitForTimeout(300);
(await page.textContent('button.big.stop')) === 'End' ? ok('back on the lesson, still running') : fail('lesson lost after switching screens');

// Part picker: jump straight to Wrap-up
await page.selectOption('.part > select', { label: 'Wrap-up' });
await page.waitForTimeout(300);
(await page.textContent('.part > span')).startsWith('Wrap-up') ? ok('part picker jumps to Wrap-up') : fail(`part ${await page.textContent('.part > span')}`);
s4.sent.some((m) => m.realtimeInput?.text?.includes('Switch now to: Wrap-up')) ? ok('model told about the part change') : fail('no part-change message');

// Restart: ends lesson 2 and starts a new one
s4.ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'x1', name: 'add_item', args: { german: 'Danke', english: 'thanks' } }] } }));
await page.waitForTimeout(300);
page.once('dialog', (d) => d.accept());
const before = sockets.length;
await page.click('button[data-action=restart]');
for (let i = 0; i < 50 && !(sockets.length > before && sockets.at(-1).sent.some((m) => m.realtimeInput?.text)); i++) await page.waitForTimeout(100);
sockets.length > before ? ok('Restart opens a new lesson') : fail('restart did not reconnect');
(await page.textContent('button.big.stop')) === 'End' ? ok('new lesson running after Restart') : fail('not running after restart');
const lessonCount = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('german-tutor'); r.onsuccess = () => { const q = r.result.transaction('lessons').objectStore('lessons').getAll(); q.onsuccess = () => res(q.result.length); }; }));
lessonCount === 3 ? ok('restarted lesson was saved') : fail(`lessons ${lessonCount}`);
await page.waitForTimeout(1100);
await page.click('button.big.stop');
await page.waitForTimeout(300);
await page.waitForTimeout(1100);
await page.click('button.big:has-text("Start")');
await page.waitForTimeout(800);
(await page.textContent('button.big.stop')) === 'End' ? ok('Start works again after End') : fail('start after end');
await page.waitForTimeout(1100);
await page.click('button.big.stop');
await page.waitForTimeout(300);

// Lesson picker: every lesson, by number only
const opts = await page.locator('.part > select option').allTextContents();
opts.length === 42 && opts.every((o, i) => o === `Lesson ${i + 1}`) ? ok('picker lists Lesson 1 to Lesson 42 and nothing else') : fail(`options ${opts}`);
await page.screenshot({ path: 'e2e/06-front.png' });
await page.selectOption('.part > select', '15');
(await page.textContent('.part > span')) === 'Lesson 15 ▾' ? ok('title shows the chosen lesson') : fail(`title ${await page.textContent('.part > span')}`);
let n0 = sockets.length;
await page.waitForTimeout(1100);
await page.click('button.big:has-text("Start")');
for (let i = 0; i < 50 && !(sockets.length > n0 && sockets.at(-1).sent.some((m) => m.realtimeInput?.text)); i++) await page.waitForTimeout(100);
const s15 = sockets.at(-1);
const p15 = s15.sent[0].setup.systemInstruction.parts[0].text;
p15.includes('- der Kaffee (plural: die Kaffees) = coffee') && !p15.includes('der Bahnhof') ? ok('chosen lesson sets the word list') : fail('lesson 15 words');
// Words outside the lesson are refused and not shown
const before15 = await page.textContent('.phrase .de');
s15.ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'z1', name: 'add_item', args: { german: 'Schmetterling', english: 'butterfly' } }, { id: 'z2', name: 'show_phrase', args: { german: 'Guten Appetit' } }] } }));
await page.waitForTimeout(400);
const refused = s15.sent.filter((m) => m.toolResponse).flatMap((m) => m.toolResponse.functionResponses);
refused.length === 2 && refused.every((r) => r.response.error) && (await page.textContent('.phrase .de')) === before15 ? ok('untaught words refused and not shown') : fail(`refused ${JSON.stringify(refused)}`);
(await page.textContent('.part > span')).startsWith('Review') ? ok('title shows the lesson part once started') : fail('title not switched to part');
await page.waitForTimeout(1100);
await page.click('button.big.stop');
await page.waitForTimeout(1200);

// Progress lists the lessons and opens one
await page.click('text=Progress');
await page.waitForTimeout(300);
const d3 = page.locator('details.topic', { has: page.getByText('Lesson 3', { exact: true }) });
await d3.locator('summary').click();
await page.screenshot({ path: 'e2e/07-progress-lessons.png' });
await d3.locator('button').click();
await page.waitForTimeout(300);
(await page.textContent('.part > span')) === 'Lesson 3 ▾' ? ok('Progress opens a lesson') : fail(`title ${await page.textContent('.part > span')}`);

// Hold-to-talk, chosen on the main screen
await page.waitForTimeout(1200);
(await page.isVisible('.talkmode')) ? ok('talk mode switch on front page') : fail('no talk mode switch');
await page.click('.talkmode button[data-mode="hold"]');
n0 = sockets.length;
await page.click('button.big:has-text("Start")');
for (let i = 0; i < 50 && !(sockets.length > n0 && sockets.at(-1).sent.some((m) => m.realtimeInput?.text)); i++) await page.waitForTimeout(100);
const hs = sockets.at(-1);
const loud = (m) => m.realtimeInput?.audio && Buffer.from(m.realtimeInput.audio.data, 'base64').some((b) => b !== 0);
(await page.isVisible('button.big.talk')) ? ok('Talk button shown in hold mode') : fail('no Talk button');
await page.waitForTimeout(600);
const quiet = hs.sent.filter((m) => m.realtimeInput?.audio);
quiet.length > 0 && !quiet.some(loud) ? ok('only silence sent while not holding') : fail(`mic leaked: ${quiet.filter(loud).length}/${quiet.length}`);
const tb = await page.locator('button.big.talk').boundingBox();
const n1 = hs.sent.length;
await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
await page.mouse.down();
await page.waitForTimeout(600);
await page.mouse.up();
const held = hs.sent.slice(n1).filter(loud).length;
held > 0 ? ok(`holding sends the microphone (${held} chunks)`) : fail('no mic while holding');
await page.waitForTimeout(400);
const n2 = hs.sent.length;
await page.waitForTimeout(400);
!hs.sent.slice(n2).some(loud) ? ok('letting go sends silence again') : fail('mic still sent after release');
await page.screenshot({ path: 'e2e/08-hold.png' });
// switch back mid-lesson, no restart
await page.click('.talkmode button[data-mode="handsfree"]');
const n3 = hs.sent.length;
await page.waitForTimeout(500);
hs.sent.slice(n3).some(loud) && !(await page.isVisible('button.big.talk')) && sockets.at(-1) === hs ? ok('switch to hands-free mid-lesson without reconnecting') : fail('mid-lesson switch failed');
await page.waitForTimeout(1100);
await page.click('button.big.stop');

// key appears nowhere except localStorage
const hosts = [...new Set(requests.map((u) => new URL(u).host))];
hosts.every((h) => h.startsWith('localhost') || h === 'generativelanguage.googleapis.com') ? ok(`only own host + Google contacted (${hosts.join(', ')})`) : fail(`hosts ${hosts}`);
requests.some((u) => u.includes(KEY)) ? fail('key in a request URL') : ok('key in no request URL');
log.some((l) => l.includes(KEY)) ? fail('key in console log') : ok('key in no console log');

await browser.close();
