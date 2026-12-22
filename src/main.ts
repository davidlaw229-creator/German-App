import './style.css';
import { requestPersistence } from './data/db';
import { h } from './ui/dom';
import { lessonRunning, lessonView } from './ui/lessonView';
import { progressView } from './ui/progressView';
import { cardsView } from './ui/cardsView';
import { settingsView } from './ui/settingsView';

const app = document.getElementById('app')!;
const routes: Record<string, () => Promise<HTMLElement>> = {
  '#/': lessonView,
  '#/cards': cardsView,
  '#/progress': progressView,
  '#/settings': settingsView,
};

async function render(): Promise<void> {
  const hash = routes[location.hash] ? location.hash : '#/';
  const tab = (href: string, label: string) => h('a', { href, class: hash === href ? 'on' : '' }, label);
  const nav = h('nav', { class: 'tabs' }, tab('#/', 'Lesson'), tab('#/cards', 'Cards'), tab('#/progress', 'Progress'), tab('#/settings', 'Settings'));
  const view = await routes[hash]();
  // The lesson keeps running on other screens; offer the way back.
  const back = hash !== '#/' && lessonRunning() ? h('a', { href: '#/', class: 'banner back' }, '● Lesson running — tap to go back') : null;
  app.replaceChildren(...[nav, back, view].filter((x): x is HTMLElement => !!x));
}

window.addEventListener('hashchange', () => void render());
void render();
void requestPersistence();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  // Pick up a new version as soon as it is published: check whenever the app comes back to the screen,
  // and reload into it, but never in the middle of a lesson.
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker
    .register('sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      const check = () => void reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
      setInterval(check, 30 * 60_000);
    })
    .catch(() => {});
  let pending = false;
  const reloadWhenIdle = (): void => {
    if (lessonRunning()) return void setTimeout(reloadWhenIdle, 10_000);
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return void (hadController = true);
    if (pending) return;
    pending = true;
    reloadWhenIdle();
  });
}
