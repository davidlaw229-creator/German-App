import './style.css';
import { requestPersistence } from './data/db';
import { h } from './ui/dom';
import { lessonRunning, lessonView } from './ui/lessonView';
import { progressView } from './ui/progressView';
import { settingsView } from './ui/settingsView';

const app = document.getElementById('app')!;
const routes: Record<string, () => Promise<HTMLElement>> = {
  '#/': lessonView,
  '#/progress': progressView,
  '#/settings': settingsView,
};

async function render(): Promise<void> {
  const hash = routes[location.hash] ? location.hash : '#/';
  const tab = (href: string, label: string) => h('a', { href, class: hash === href ? 'on' : '' }, label);
  const nav = h('nav', { class: 'tabs' }, tab('#/', 'Lesson'), tab('#/progress', 'Progress'), tab('#/settings', 'Settings'));
  const view = await routes[hash]();
  // The lesson keeps running on other screens; offer the way back.
  const back = hash !== '#/' && lessonRunning() ? h('a', { href: '#/', class: 'banner back' }, '● Lesson running — tap to go back') : null;
  app.replaceChildren(...[nav, back, view].filter((x): x is HTMLElement => !!x));
}

window.addEventListener('hashchange', () => void render());
void render();
void requestPersistence();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
