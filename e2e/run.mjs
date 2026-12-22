// End-to-end check in headless Chromium with a fake microphone and a fake Gemini server.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const KEY = 'AIzaSyE2EFAKEKEY_0000000000000000000000';
const base = process.argv[2] ?? 'http://localhost:4173/';
const log = [];
const fail = (m) => { console.error('FAIL:', m); process.exitCode = 1; };
const ok = (m) => console.log('ok -', m);

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['microphone', 'notifications'] });
// Record phone notifications (the test server is plain http, so stand in for the service worker).
await ctx.addInitScript(() => {
  window.__notes = [];
  window.__said = [];
  if (window.speechSynthesis) SpeechSynthesis.prototype.speak = (u) => window.__said.push(`${u.text}|${u.lang}`);
  // Headless Chromium always answers "denied"; act like a phone that has not been asked yet.
  let perm = localStorage.getItem('__perm') ?? 'default';
  Object.defineProperty(Notification, 'permission', { get: () => perm });
  Notification.requestPermission = () => { perm = 'granted'; localStorage.setItem('__perm', perm); return Promise.resolve(perm); };
  Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', { get: () => Promise.resolve({ showNotification: (title, o) => { window.__notes.push({ title, body: o.body }); return Promise.resolve(); } }) });
});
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
(await page.isVisible('text=Get the words to learn as a phone notification')) ? ok('front page offers lesson notifications') : fail('no notification offer');
await page.click('.banner button:has-text("Turn on")');
await page.waitForTimeout(300);
(await page.textContent('.stack')).includes('you will get a notification') ? ok('notifications turned on with one tap') : fail('turn on failed');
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
// a noise after the tutor's turn is not an answer
s1.ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: ' hmm ' } } }));
s1.ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'n1', name: 'record_result', args: { item: 'Guten Tag', correct: true, said: '' } }] } }));
await page.waitForTimeout(400);
const nr = s1.sent.find((m) => m.toolResponse?.functionResponses[0].id === 'n1')?.toolResponse.functionResponses[0].response;
nr?.result === 'not saved' ? ok('noise not recorded as an answer') : fail(`noise response ${JSON.stringify(nr)}`);
s1.ws.send(JSON.stringify({ serverContent: { turnComplete: true } }));

// My words: floating list, opens, updates live, drags, remembers where it was, closes
await page.click('.vocab-fab');
await page.waitForTimeout(300);
(await page.isVisible('.vocab-panel')) && (await page.textContent('.vocab-list')).includes('Guten Tag') ? ok('word list opens and shows learnt words') : fail(`word list ${await page.textContent('.vocab-list')}`);
s1.ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'v1', name: 'add_item', args: { german: 'Wasser', english: 'water', article: 'das' } }] } }));
await page.waitForTimeout(500);
(await page.textContent('.vocab-list')).includes('das Wasser') ? ok('new word appears in the open list at once') : fail('list not updated live');
const b0 = await page.locator('.vocab-panel').boundingBox();
const hb = await page.locator('.vocab-head b').boundingBox();
await page.mouse.move(hb.x + 5, hb.y + 5);
await page.mouse.down();
await page.mouse.move(hb.x - 60, hb.y + 200, { steps: 8 });
await page.mouse.up();
const b1 = await page.locator('.vocab-panel').boundingBox();
Math.abs(b1.x - b0.x) > 40 && Math.abs(b1.y - b0.y) > 150 ? ok('word list can be dragged around') : fail(`drag ${JSON.stringify(b0)} -> ${JSON.stringify(b1)}`);
await page.screenshot({ path: 'e2e/08-words.png' });
await page.click('.vocab-close');
(await page.isVisible('.vocab-panel')) ? fail('list did not close') : ok('word list closes');
await page.click('.vocab-fab');
await page.waitForTimeout(300);
const b2 = await page.locator('.vocab-panel').boundingBox();
Math.abs(b2.x - b1.x) < 3 && Math.abs(b2.y - b1.y) < 3 ? ok('reopens where it was left') : fail('position not remembered');
await page.click('.vocab-close');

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

// time: role-play 10 min -> wrap-up message
await page.clock.runFor(10 * 60_000 + 2000);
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
const notes = await page.evaluate(() => window.__notes);
notes.length === 1 && notes[0].title === 'Lesson 1 done — words to learn' && notes[0].body.includes('New: Guten Tag – Good day') && notes[0].body.includes('das Wasser – water')
  ? ok(`phone notification after the lesson: "${notes[0].title} / ${notes[0].body.replace(/\n/g, ' / ')}"`)
  : fail(`notifications ${JSON.stringify(notes)}`);
(await page.textContent('.banner.words')).includes('Guten Tag') ? ok('words to learn also shown on the front page') : fail('no words card');
await page.screenshot({ path: 'e2e/09-after-lesson.png' });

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
p2.includes('Items due for review:\n- Guten Tag = Good day') ? ok('missed item due in next lesson') : fail('missed item not in review');
const start2 = s4.sent.find((m) => m.realtimeInput?.text)?.realtimeInput.text ?? '';
start2.includes('starts now with: New material') ? ok('lesson 2 starts with new material while under 3 words are known') : fail(start2);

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
// tutor uses German David hasn't learnt -> the app tells it to explain
s4.ws.send(JSON.stringify({ serverContent: { outputTranscription: { text: 'Möchten Sie einen Kaffee mit Milch?' } } }));
s4.ws.send(JSON.stringify({ serverContent: { turnComplete: true } }));
await page.waitForTimeout(400);
s4.sent.some((m) => m.realtimeInput?.text?.includes('has not learnt: möchten')) ? ok('untaught words flagged to the tutor') : fail('untaught words not flagged');
s4.sent[0].setup.systemInstruction.parts[0].text.includes('Words David has learnt (use only these') ? ok('tutor gets the list of learnt words') : fail('no learnt-words list');

// Restart: ends lesson 2 and starts a new one
s4.ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: 'x1', name: 'add_item', args: { german: 'Danke', english: 'thanks' } }] } }));
await page.waitForTimeout(300);
page.once('dialog', (d) => d.accept());
const before = sockets.length;
await page.click('button[data-action=restart]');
for (let i = 0; i < 50 && !(sockets.length > before && sockets.at(-1).sent.some((m) => m.realtimeInput?.text)); i++) await page.waitForTimeout(100);
sockets.length > before ? ok('Restart reconnects') : fail('restart did not reconnect');
sockets.at(-1).sent[0].setup.systemInstruction.parts[0].text.includes('Lesson number 2.') ? ok('Restart starts the same lesson (2) again') : fail('restart changed the lesson number');
(sockets.at(-1).sent.find((m) => m.realtimeInput?.text)?.realtimeInput.text ?? '').includes('starts now with: New material') ? ok('restarted lesson begins at the start') : fail('restart did not begin at the start');
(await page.textContent('button.big.stop')) === 'End' ? ok('new lesson running after Restart') : fail('not running after restart');
const lessonCount = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('german-tutor'); r.onsuccess = () => { const q = r.result.transaction('lessons').objectStore('lessons').getAll(); q.onsuccess = () => res(q.result.length); }; }));
lessonCount === 3 ? ok('restart kept the real attempt as lesson 2 and started lesson 2 again') : fail(`lessons ${lessonCount}`);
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

// Tap the "Lesson N" title to change the lesson
await page.selectOption('.topic-select', 't:3');
(await page.textContent('.topic-line > span')).startsWith('Topic 3') ? ok('topic line under the title changes the topic') : fail(`topic ${await page.textContent('.topic-line > span')}`);
// Topic picker
await page.selectOption('.topic-select', 't:4');
let n0 = sockets.length;
await page.waitForTimeout(1100);
await page.click('button.big:has-text("Start")');
for (let i = 0; i < 50 && !(sockets.length > n0 && sockets.at(-1).sent.some((m) => m.realtimeInput?.text)); i++) await page.waitForTimeout(100);
sockets.at(-1).sent[0].setup.systemInstruction.parts[0].text.includes('Current topic: Ordering food') ? ok('chosen topic used') : fail('topic not used');
await page.waitForTimeout(1100);
await page.click('button.big.stop');
await page.waitForTimeout(300);

// Redo lesson 1 from Progress
await page.click('text=Progress');
await page.waitForTimeout(300);
const d1 = page.locator('details', { has: page.locator('summary', { hasText: '#1 ' }) });
await d1.locator('summary').click();
await d1.locator('button:has-text("words again")').click();
await page.waitForTimeout(300);
(await page.textContent('.part > span')).startsWith('Lesson 1 (again)') ? ok('Progress → repeat shows in the top-left title') : fail(`title ${await page.textContent('.part > span')}`);

n0 = sockets.length;
await page.waitForTimeout(1100);
await page.click('button.big:has-text("Start")');
for (let i = 0; i < 50 && !(sockets.length > n0 && sockets.at(-1).sent.some((m) => m.realtimeInput?.text)); i++) await page.waitForTimeout(100);
const rp = sockets.at(-1).sent[0].setup.systemInstruction.parts[0].text;
rp.includes('redo lesson 1') && rp.includes('- Guten Tag = Good day') && !rp.includes('- Danke =') ? ok('redo reviews lesson 1 words only') : fail('redo prompt wrong');
await page.screenshot({ path: 'e2e/06-redo.png' });
(await page.textContent('.part > span')).startsWith('New') ? ok('repeat starts from the beginning (title shows the part)') : fail('title not switched to part');
await page.waitForTimeout(1100);
await page.click('button.big.stop');
await page.waitForTimeout(1200);
// Repeat chosen straight from the front page
const opts = await page.locator('.part > select option').allTextContents();
opts.some((o) => o.startsWith('Lesson 1 ·')) ? ok('front page lists past lessons to repeat') : fail(`options ${opts}`);
const v1 = await page.locator('.part > select option', { hasText: 'Lesson 1 ·' }).getAttribute('value');
await page.selectOption('.part > select', v1);
(await page.isDisabled('.topic-select')) ? ok('repeat keeps that lesson\'s topic') : fail('topic not locked on repeat');
n0 = sockets.length;
await page.click('button.big:has-text("Start")');
for (let i = 0; i < 50 && !(sockets.length > n0 && sockets.at(-1).sent.some((m) => m.realtimeInput?.text)); i++) await page.waitForTimeout(100);
sockets.at(-1).sent[0].setup.systemInstruction.parts[0].text.includes('redo lesson 1') ? ok('repeat from front page works') : fail('front-page repeat failed');
(await page.textContent('.phrase .de')) === '' ? ok('old phrase cleared') : fail(`phrase ${await page.textContent('.phrase .de')}`);
await page.waitForTimeout(1100);
await page.click('button.big.stop');

// Hold-to-talk, chosen on the main screen
await page.waitForTimeout(1200);
await page.selectOption('.part > select', '');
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
await page.screenshot({ path: 'e2e/07-hold.png' });
// switch back mid-lesson, no restart
await page.click('.talkmode button[data-mode="handsfree"]');
const n3 = hs.sent.length;
await page.waitForTimeout(500);
hs.sent.slice(n3).some(loud) && !(await page.isVisible('button.big.talk')) && sockets.at(-1) === hs ? ok('switch to hands-free mid-lesson without reconnecting') : fail('mid-lesson switch failed');
await page.waitForTimeout(1100);
await page.click('button.big.stop');

// After a repeat ends, the title moves back to the next lesson; every lesson is listed in order
await page.waitForTimeout(1200);
(await page.textContent('.part > span')).startsWith('Lesson 3') ? ok('after a lesson, title goes to the next lesson (3)') : fail(`title after end ${await page.textContent('.part > span')}`);
const list = await page.locator('.part > select option').allTextContents();
list.length === 3 && list[0].startsWith('Lesson 1 ·') && list[1].startsWith('Lesson 2 ·') && list[2].startsWith('Lesson 3 · next') ? ok(`lesson list in order: ${list.join(' | ')}`) : fail(`list ${list.join(' | ')}`);

// Tap a word in My words to hear it
await page.waitForTimeout(1200);
await page.click('.vocab-fab');
await page.waitForTimeout(300);
await page.click('.vocab-row:has-text("Guten Tag")');
(await page.evaluate(() => window.__said)).includes('Guten Tag|de-DE') ? ok('tapping a word says it in German') : fail(`said ${await page.evaluate(() => window.__said)}`);
await page.click('.vocab-close');

// Quick flashcards
await page.click('nav >> text=Cards');
await page.waitForTimeout(400);
const total = Number((await page.textContent('.card-count')).match(/of (\d+)/)[1]);
total >= 2 ? ok(`flashcards ready (${total} cards)`) : fail(`cards ${total}`);
const en1 = await page.textContent('.card-en');
!(await page.isVisible('.card-de')) ? ok(`card shows English first ("${en1}")`) : fail('German visible too early');
await page.click('button:has-text("Show German")');
const de1 = await page.textContent('.card-de');
(await page.isVisible('.card-de')) && (await page.evaluate(() => window.__said)).some((s) => s.startsWith(de1)) ? ok(`"Show German" reveals and says it ("${de1}")`) : fail('reveal/speak failed');
const before1 = await page.evaluate((g) => new Promise((res) => { const r = indexedDB.open('german-tutor'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => res(q.result.find((i) => g.endsWith(i.german))); }; }), de1);
await page.click('button:has-text("✗ Missed")');
await page.waitForTimeout(300);
const after1 = await page.evaluate((g) => new Promise((res) => { const r = indexedDB.open('german-tutor'); r.onsuccess = () => { const q = r.result.transaction('items').objectStore('items').getAll(); q.onsuccess = () => res(q.result.find((i) => g.endsWith(i.german))); }; }), de1);
after1.wrong === before1.wrong + 1 ? ok('a missed card is saved (comes back next lesson)') : fail('miss not saved');
for (let i = 1; i < total; i++) { await page.click('button:has-text("Show German")'); await page.click('button:has-text("✓ Knew it")'); await page.waitForTimeout(150); }
await page.screenshot({ path: 'e2e/10-cards-done.png' });
(await page.textContent('main')).includes(`Done: ${total - 1} of ${total} known`) ? ok('round summary shown') : fail(`summary ${await page.textContent('main')}`);

// key appears nowhere except localStorage
const hosts = [...new Set(requests.map((u) => new URL(u).host))];
hosts.every((h) => h.startsWith('localhost') || h === 'generativelanguage.googleapis.com') ? ok(`only own host + Google contacted (${hosts.join(', ')})`) : fail(`hosts ${hosts}`);
requests.some((u) => u.includes(KEY)) ? fail('key in a request URL') : ok('key in no request URL');
log.some((l) => l.includes(KEY)) ? fail('key in console log') : ok('key in no console log');

await browser.close();
