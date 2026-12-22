import { MODEL } from '../config';
import { makeBackup, markBackedUp, parseBackup, restoreBackup, shareOrDownload } from '../data/backup';
import { db, requestPersistence } from '../data/db';
import { disableNotify, enableNotify, notifyOn, notifySupported } from './notify';
import { deleteApiKey, getApiKey, getSettings, saveSettings, setApiKey } from '../data/settings';
import { listMicrophones } from '../audio/engine';
import { h } from './dom';

export async function backupNow(): Promise<void> {
  const b = await makeBackup();
  const name = `deutsch-backup-${b.exportedAt.slice(0, 10)}.json`;
  try {
    await shareOrDownload(name, JSON.stringify(b, null, 1), 'application/json');
    await markBackedUp();
  } catch {
    /* cancelled */
  }
}

export async function settingsView(): Promise<HTMLElement> {
  const s = getSettings();
  const status = h('p', { class: 'small' });
  const hasKey = !!getApiKey();

  // ---- key ----
  const keyInput = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: hasKey ? 'Key saved on this phone' : 'Paste your Gemini API key' }) as HTMLInputElement;
  const keyState = h('p', { class: 'small' }, hasKey ? 'A key is saved in this browser only.' : 'No key saved.');
  const keyCard = h(
    'section',
    { class: 'card stack' },
    h('h2', {}, 'Gemini API key'),
    keyInput,
    h(
      'div',
      { class: 'row' },
      h('button', {
        onclick: () => {
          const v = keyInput.value.trim();
          if (!v) return;
          setApiKey(v);
          keyInput.value = '';
          keyInput.placeholder = 'Key saved on this phone';
          keyState.textContent = 'Saved in this browser only. It is sent only to Google.';
        },
      }, 'Save key'),
      h('button', {
        onclick: () => {
          deleteApiKey();
          keyInput.placeholder = 'Paste your Gemini API key';
          keyState.textContent = 'Key deleted from this phone.';
        },
      }, 'Delete key'),
    ),
    keyState,
    h('p', { class: 'small' }, 'Get a key at aistudio.google.com → Get API key. The key never leaves this phone except to Google, and is never included in backups.'),
  );

  // ---- audio ----
  const silence = h('input', { type: 'range', min: '400', max: '2500', step: '100', value: String(s.silenceMs) }) as HTMLInputElement;
  const noiseBox = h('input', { type: 'checkbox' }) as HTMLInputElement;
  noiseBox.checked = s.ignoreNoise;
  noiseBox.addEventListener('change', () => saveSettings({ ...getSettings(), ignoreNoise: noiseBox.checked }));
  const silenceLabel = h('span', {}, `${s.silenceMs} ms`);
  silence.addEventListener('input', () => {
    silenceLabel.textContent = `${silence.value} ms`;
    saveSettings({ ...getSettings(), silenceMs: Number(silence.value) });
  });
  const micSelect = h('select') as HTMLSelectElement;
  const fillMics = async () => {
    const mics = await listMicrophones();
    micSelect.replaceChildren(h('option', { value: '' }, 'Default (phone or AirPods)'));
    mics.forEach((m, i) => micSelect.append(h('option', { value: m.deviceId }, m.label || `Microphone ${i + 1}`)));
    micSelect.value = getSettings().micDeviceId;
    if (micSelect.value !== getSettings().micDeviceId) micSelect.value = '';
  };
  micSelect.addEventListener('change', () => saveSettings({ ...getSettings(), micDeviceId: micSelect.value }));
  await fillMics();
  const voice = h('input', { type: 'text', value: s.voiceName, placeholder: 'Default voice', autocapitalize: 'off' }) as HTMLInputElement;
  voice.addEventListener('change', () => saveSettings({ ...getSettings(), voiceName: voice.value.trim() }));
  const notifyBox = h('input', { type: 'checkbox' }) as HTMLInputElement;
  notifyBox.checked = notifyOn();
  const notifyNote = h('p', { class: 'small' }, notifySupported() ? 'A notification after each lesson with its new words and the ones to practise.' : 'On iPhone, notifications work once the app is added to the Home Screen and opened from there.');
  notifyBox.disabled = !notifySupported();
  notifyBox.addEventListener('change', async () => {
    if (notifyBox.checked) {
      notifyBox.checked = await enableNotify();
      if (!notifyBox.checked) notifyNote.textContent = 'Notifications are blocked. Allow them in the iPhone Settings app → Notifications → Deutsch, then try again.';
    } else disableNotify();
  });
  const notifyCard = h('section', { class: 'card stack' }, h('h2', {}, 'Notifications'), h('label', { class: 'row' }, notifyBox, h('span', {}, '🔔 Words to learn after each lesson')), notifyNote);
  const audioCard = h(
    'section',
    { class: 'card stack' },
    h('h2', {}, 'Listening'),
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('span', {}, 'Pause before my turn ends'), silenceLabel),
    silence,
    h('p', { class: 'small' }, 'Longer = more time to think mid-sentence. Start at 800 ms; raise it if the tutor cuts you off.'),
    h('label', { class: 'row' }, noiseBox, h('span', {}, 'Ignore background noise (coughs, taps, other voices)')),
    h('span', {}, 'Microphone'),
    micSelect,
    h('button', {
      onclick: async () => {
        try {
          const st = await navigator.mediaDevices.getUserMedia({ audio: true });
          st.getTracks().forEach((t) => t.stop());
        } catch {
          /* ignore */
        }
        await fillMics();
      },
    }, 'Find microphones'),
    h('p', { class: 'small' }, 'iPhone Safari does not let web pages pick a microphone: connect AirPods and they are used automatically. Echo cancellation is always on.'),
    h('span', {}, 'Voice name (optional)'),
    voice,
  );

  // ---- data ----
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' }) as HTMLInputElement;
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    try {
      const b = parseBackup(await f.text());
      if (!confirm(`Replace all lesson data on this phone with the backup from ${b.exportedAt.slice(0, 10)} (${b.items.length} items, ${b.lessons.length} lessons)?`)) return;
      await restoreBackup(b);
      status.textContent = 'Restored.';
    } catch (e) {
      status.textContent = (e as Error).message;
    }
    fileInput.value = '';
  });
  const persisted = await requestPersistence();
  const meta = await db.getMeta();
  const dataCard = h(
    'section',
    { class: 'card stack' },
    h('h2', {}, 'Backup'),
    h('p', {}, `Last backup: ${meta.lastBackupAt ? meta.lastBackupAt.slice(0, 10) : 'never'}. Storage is ${persisted ? 'marked persistent' : 'not marked persistent (the browser may clear it)'}.`),
    h('div', { class: 'row' }, h('button', { onclick: async () => { await backupNow(); status.textContent = 'Backup created.'; } }, 'Back up to file'), h('button', { onclick: () => fileInput.click() }, 'Restore from file')),
    fileInput,
    h('p', { class: 'small' }, 'Save the backup to Files, iCloud Drive or Google Drive. It contains your words and lesson history, never the API key.'),
    status,
  );

  const about = h('section', { class: 'card' }, h('h2', {}, 'About'), h('p', { class: 'small' }, `Model: ${MODEL}. No analytics, no third-party scripts. Data stays on this phone.`));
  return h('main', {}, keyCard, audioCard, notifyCard, dataCard, about);
}
