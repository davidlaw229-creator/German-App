// Build guard: fail if anything that looks like a Google API key, or a third-party script/host,
// ends up in the built files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? 'dist';
const files = [];
const walk = (d) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f))));
walk(root);
let bad = 0;
for (const f of files) {
  if (/\.(png|ico)$/.test(f)) continue;
  const s = readFileSync(f, 'utf8');
  if (/AIza[0-9A-Za-z_-]{30,}/.test(s)) {
    console.error(`Possible API key in ${f}`);
    bad++;
  }
  for (const m of s.matchAll(/<script[^>]+src=["']([^"']+)/g)) {
    if (/^https?:/.test(m[1])) {
      console.error(`Third-party script in ${f}: ${m[1]}`);
      bad++;
    }
  }
  for (const m of s.matchAll(/(?:https?|wss?):\/\/([a-z0-9.-]+)/gi)) {
    const host = m[1].toLowerCase();
    const allowed = ['generativelanguage.googleapis.com', 'www.w3.org', 'aistudio.google.com'];
    if (!allowed.includes(host)) {
      console.error(`Unexpected host in ${f}: ${host}`);
      bad++;
    }
  }
}
if (bad) process.exit(1);
console.log(`No keys or third-party hosts in ${files.length} built files.`);
