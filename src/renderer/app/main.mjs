import { $, h } from '../components/dom.mjs';
import { createChat } from '../panels/chat.mjs';
import { createActivity } from '../panels/activity.mjs';
import { createSettings } from '../panels/settings.mjs';
import { createVoice } from '../panels/voice.mjs';

const api = window.freefall;
const app = { data: null, state: { status: 'idle', desktopMode: false }, control: { control: 'user' } };

let toastTimer;
function toast(text) {
  const node = $('toast');
  node.textContent = String(text).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 5000);
}

async function call(channel, payload) {
  try {
    return await api.invoke(channel, payload);
  } catch (error) {
    toast(error.message);
    throw error;
  }
}

async function updateSettings(patch) {
  const result = await call('settings:update', patch);
  app.data.settings = result.settings;
  app.data.speech = result.speech;
  app.data.shortcutFailures = result.shortcutFailures;
  applySettings();
  return result;
}

const chat = createChat({ onAction: (text) => { draft.value = text; autosize(); draft.focus(); } });
const activity = createActivity();
const voice = createVoice({ app, call, toast, addToDraft });
const settingsView = createSettings({ app, call, updateSettings, toast, voice });
const draft = $('draft');

function autosize() {
  draft.style.height = 'auto';
  draft.style.height = `${Math.min(draft.scrollHeight, 140)}px`;
  $('send-button').disabled = !draft.value.trim();
}

function addToDraft(text) {
  draft.value = draft.value.trim() ? `${draft.value.trimEnd()} ${text}` : text;
  autosize();
  draft.focus();
}

async function send() {
  const text = draft.value.trim();
  if (!text) return;
  draft.value = '';
  autosize();
  try {
    await call('chat:send', text);
  } catch {
    addToDraft(text); // never lose what was typed
  }
}

function applySettings() {
  const { speech, appearance } = app.data.settings;
  document.body.classList.toggle('reduce-motion', appearance.reduceMotion);
  $('mode-voice').setAttribute('aria-checked', String(speech.voiceInput));
  $('mode-text').setAttribute('aria-checked', String(!speech.voiceInput));
  voice.sync();
  chat.setEmptyState(emptyState());
}

function emptyState() {
  const { settings, speech } = app.data;
  const step = (done, text, section) => h('li', { class: done ? 'done' : '' },
    h('span', {}, text), done ? null : h('button', { class: 'text', onclick: () => openSettings(section) }, 'Set up'));
  return h('div', { class: 'empty' },
    h('h2', {}, 'What can I help with?'),
    h('p', {}, 'Ask a question, or start desktop control and tell me what to do on your screen.'),
    h('ul', { class: 'checklist' },
      step(!!settings.ai.baseUrl && !!settings.ai.chatModel, 'Connect an AI endpoint', 'provider'),
      settings.speech.voiceInput ? step(!!speech.binary && speech.modelReady, 'Install a local Whisper model', 'speech') : null));
}

const BUSY = { thinking: 'Thinking…', observing: 'Looking at the screen…', acting: 'Working…', awaiting_confirmation: 'Waiting for your approval', paused: 'Paused' };

function applyState(state) {
  app.state = state;
  const busy = state.status !== 'idle';
  $('run-bar').hidden = !busy;
  $('run-bar').classList.toggle('paused', state.status === 'paused');
  $('run-text').textContent = state.status === 'acting' || state.status === 'paused' ? state.detail || BUSY[state.status] : BUSY[state.status] || '';
  $('pause-button').textContent = state.status === 'paused' ? 'Resume' : 'Pause';
  const desktop = $('desktop-button');
  desktop.setAttribute('aria-pressed', String(state.desktopMode));
  desktop.textContent = state.desktopMode ? 'Stop desktop control' : 'Start desktop control';
}

function applyControl(control) {
  app.control = control;
  $('control-banner').hidden = control.control === 'user';
  $('control-banner').classList.toggle('warn', control.control === 'captured');
  $('control-text').textContent = control.control === 'captured' ? control.note : 'Freefall is controlling your mouse. Move it to take over.';
  if (control.control === 'user' && control.note) toast(`You have the mouse. ${control.note}`);
}

function applyConnection({ status, message }) {
  $('connection-dot').className = `dot ${status}`;
  const labels = { unknown: app.data?.settings.ai.baseUrl ? 'Not tested' : 'Not configured', testing: 'Testing…', connected: 'Connected', error: 'Connection problem' };
  $('connection-text').textContent = labels[status] || status;
  $('connection-text').title = message || '';
}

function applyConfirm(confirm) {
  $('confirm-card').hidden = !confirm;
  if (!confirm) return;
  $('confirm-text').textContent = confirm.description;
  const answer = (approved) => call('agent:confirm', { id: confirm.id, approved });
  $('confirm-allow').onclick = () => answer(true);
  $('confirm-deny').onclick = () => answer(false);
  showView('chat');
  $('confirm-deny').focus();
}

function showView(name) {
  $('chat-view').hidden = name !== 'chat';
  $('settings-view').hidden = name !== 'settings';
}

function openSettings(section) {
  setCollapsed(false);
  showView('settings');
  settingsView.render(section);
}

function setCollapsed(collapsed) {
  document.body.classList.toggle('collapsed', collapsed);
  const button = $('collapse-button');
  button.setAttribute('aria-expanded', String(!collapsed));
  button.title = collapsed ? 'Expand' : 'Collapse';
  button.setAttribute('aria-label', button.title);
  call('window:collapse', collapsed);
}

async function toggleDesktop() {
  if (!app.state.desktopMode && !app.data.settings.automation.consentGiven) {
    $('consent-shortcut').textContent = app.data.settings.shortcuts.stop.replace('CommandOrControl', app.data.platform === 'darwin' ? '⌘' : 'Ctrl');
    $('consent-dialog').showModal();
    return;
  }
  const result = await call('desktop:setMode', !app.state.desktopMode);
  applyState(result.state);
  if (result.warning) toast(result.warning);
}

api.onEvent((event) => {
  if (!app.data) return;
  switch (event.type) {
    case 'message': chat.add(event.message); break;
    case 'delta': chat.delta(event.id, event.text); break;
    case 'activity': activity.add(event.entry); break;
    case 'state': applyState(event.state); break;
    case 'control': applyControl(event); break;
    case 'connection': applyConnection(event); break;
    case 'confirm': applyConfirm(event); break;
    case 'confirm-closed': applyConfirm(null); break;
    case 'download': settingsView.progress(event); break;
    case 'toggle-listening': voice.toggle(); break;
    case 'toast': toast(event.text); break;
    default: break;
  }
});

$('send-button').addEventListener('click', send);
draft.addEventListener('input', autosize);
draft.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    send();
  } else if (event.key === 'ArrowUp' && !draft.value) {
    // Recall the last instruction to correct it.
    const last = chat.lastUserText();
    if (last) { event.preventDefault(); addToDraft(last); }
  }
});
$('mic-button').addEventListener('click', () => voice.toggle());
$('mode-text').addEventListener('click', () => updateSettings({ speech: { voiceInput: false } }));
$('mode-voice').addEventListener('click', () => updateSettings({ speech: { voiceInput: true } }));
$('desktop-button').addEventListener('click', toggleDesktop);
$('consent-cancel').addEventListener('click', () => $('consent-dialog').close());
$('consent-accept').addEventListener('click', async () => {
  $('consent-dialog').close();
  await updateSettings({ automation: { consentGiven: true } });
  toggleDesktop();
});
$('stop-button').addEventListener('click', () => call('agent:stop'));
$('pause-button').addEventListener('click', () => call(app.state.status === 'paused' ? 'agent:resume' : 'agent:pause'));
$('settings-button').addEventListener('click', () => ($('settings-view').hidden ? openSettings() : showView('chat')));
$('settings-back').addEventListener('click', () => showView('chat'));
$('collapse-button').addEventListener('click', () => setCollapsed(!document.body.classList.contains('collapsed')));
$('clear-button').addEventListener('click', async () => {
  await call('chat:clear');
  chat.clear();
  activity.clear();
  showView('chat');
});
$('activity-button').addEventListener('click', () => {
  const panel = $('activity-panel');
  panel.hidden = !panel.hidden;
  $('activity-button').setAttribute('aria-expanded', String(!panel.hidden));
  showView('chat');
});
$('activity-clear').addEventListener('click', async () => { await call('activity:clear'); activity.clear(); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('settings-view').hidden) showView('chat');
});

const data = await call('app:getState');
app.data = data;
document.body.classList.add(data.platform);
chat.setEmptyState(emptyState());
data.messages.forEach((m) => chat.add(m));
data.activity.forEach((e) => activity.add(e));
applySettings();
applyState(data.state);
applyControl({ ...data.control, note: '' });
applyConnection(data.connection);
applyConfirm(data.confirm);
autosize();
if (data.shortcutFailures.length) toast(`Shortcut unavailable: ${data.shortcutFailures.map((f) => f.accelerator).join(', ')}`);
document.body.dataset.ready = 'true';
