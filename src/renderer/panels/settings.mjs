import { $, h } from '../components/dom.mjs';
import { listMicrophones } from '../speech/audioCapture.mjs';

export function createSettings({ app, call, updateSettings, toast, voice }) {
  const body = $('settings-body');
  const open = new Set(['provider']);
  let progressNode = null;

  const get = (path) => path.split('.').reduce((o, k) => o[k], app.data.settings);
  const patch = (path, value) => path.split('.').reduceRight((acc, key) => ({ [key]: acc }), value);
  const save = (path, value) => updateSettings(patch(path, value)).catch(() => {});

  function field(path, label, type = 'text', { options, hint, min, max, step, placeholder } = {}) {
    const id = `f-${path.replaceAll('.', '-')}`;
    const value = get(path);
    let input;
    if (type === 'toggle') {
      input = h('input', { id, type: 'checkbox', role: 'switch', checked: value, onchange: (e) => save(path, e.target.checked) });
    } else if (type === 'select') {
      input = h('select', { id, onchange: (e) => save(path, e.target.value) },
        options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
    } else if (type === 'textarea') {
      input = h('textarea', { id, rows: 3, placeholder, onchange: (e) => save(path, e.target.value) }, value);
    } else {
      input = h('input', {
        id, type, min, max, step, placeholder, value,
        onchange: (e) => save(path, type === 'number' || type === 'range' ? Number(e.target.value) : e.target.value.trim())
      });
    }
    return h('div', { class: `field ${type}` }, h('label', { for: id }, label), input, hint ? h('small', {}, hint) : null);
  }

  const section = (id, title, ...children) => {
    const node = h('details', { id: `section-${id}`, open: open.has(id) }, h('summary', {}, title), h('div', { class: 'section-body' }, ...children));
    node.addEventListener('toggle', () => (node.open ? open.add(id) : open.delete(id)));
    return node;
  };

  function provider() {
    const key = h('input', { id: 'api-key', type: 'password', autocomplete: 'off', placeholder: app.data.hasApiKey ? '•••••••• saved' : 'sk-…' });
    const result = h('p', { class: 'result', role: 'status', id: 'test-result' });
    return section('provider', 'AI provider & endpoint',
      field('ai.adapter', 'Provider type', 'select', { options: [['openai-compatible', 'OpenAI-compatible'], ['azure-openai', 'Azure OpenAI']] }),
      field('ai.baseUrl', 'API base URL', 'text', { placeholder: 'https://api.openai.com/v1', hint: 'Everything you send to the AI goes to this address.' }),
      app.data.settings.ai.adapter === 'azure-openai' ? field('ai.apiVersion', 'API version') : null,
      h('div', { class: 'field' }, h('label', { for: 'api-key' }, 'API key'),
        h('div', { class: 'row' }, key,
          h('button', { onclick: async () => {
            if (!key.value) return;
            const saved = await call('credentials:set', key.value);
            app.data.hasApiKey = saved.hasApiKey;
            toast(saved.persisted ? 'Key saved in the system keychain.' : 'No secure storage available: the key is kept until you quit.');
            render();
          } }, 'Save'),
          app.data.hasApiKey ? h('button', { onclick: async () => { app.data.hasApiKey = (await call('credentials:clear')).hasApiKey; render(); } }, 'Remove') : null),
        h('small', {}, app.data.secureStorage ? 'Encrypted with your operating system keychain. Optional for local servers.' : 'Secure storage is unavailable, so the key will not be written to disk.')),
      field('ai.timeoutSeconds', 'Request timeout (seconds)', 'number', { min: 5, max: 600 }),
      field('ai.maxRetries', 'Retries for failed model requests', 'number', { min: 0, max: 5, hint: 'Desktop actions are never retried.' }),
      field('ai.stream', 'Stream responses', 'toggle'),
      field('ai.toolMode', 'Tool calling', 'select', {
        options: [['auto', 'Automatic'], ['native', 'Native only'], ['text', 'Text-based']],
        hint: 'Text-based works with models that have no tool support. Automatic switches to it when the endpoint rejects tools.'
      }),
      field('ai.extraParams', 'Advanced request parameters (JSON)', 'textarea', { placeholder: '{"temperature": 0.2}' }),
      h('button', { class: 'primary', id: 'test-connection', onclick: async (e) => {
        const button = e.currentTarget;
        button.disabled = true;
        result.textContent = 'Testing…';
        try {
          const report = await call('ai:test');
          result.textContent = report.ok
            ? `Connected. Tool calling: ${report.tools}. Image input: ${report.vision}.${report.textTools ? ` Text-based tool calls: ${report.textTools}. If actions never run, set Tool calling to Text-based.` : ''}`
            : report.message;
          result.className = `result ${report.ok ? 'ok' : 'bad'}`;
        } finally {
          button.disabled = false;
        }
      } }, 'Test connection'),
      result);
  }

  function models() {
    return section('models', 'Chat & vision models',
      field('ai.chatModel', 'Chat model', 'text', { placeholder: 'model name' }),
      field('ai.visionModel', 'Vision model', 'text', { placeholder: 'blank = use the chat model', hint: 'Used whenever a screenshot is attached. It must accept images.' }));
  }

  function speech() {
    const info = app.data.speech;
    const microphone = h('select', { id: 'microphone', onchange: (e) => save('speech.microphoneId', e.target.value) }, h('option', { value: '' }, 'System default'));
    if (app.data.settings.speech.voiceInput) {
      listMicrophones().then((mics) => mics.forEach((m) => microphone.append(h('option', { value: m.id, selected: m.id === app.data.settings.speech.microphoneId }, m.label)))).catch(() => {});
    }
    progressNode = h('div', { class: 'progress', hidden: !info.downloading }, h('progress', { max: 100 }), h('span', {}),
      h('button', { onclick: () => call('speech:cancelDownload') }, 'Cancel'));
    const list = info.models.map((m) => h('li', {},
      h('label', {},
        h('input', { type: 'radio', name: 'model', checked: app.data.settings.speech.model === m.id, disabled: !m.installed, onchange: () => save('speech.model', m.id).then(render) }),
        h('span', {}, m.label), h('small', {}, `${m.sizeMb} MB · ${m.note}`)),
      m.installed ? h('span', { class: 'tag ok' }, 'Installed') : h('button', { onclick: async () => {
        progressNode.hidden = false;
        try {
          app.data.speech = await call('speech:downloadModel', m.id);
          await updateSettings({ speech: { model: m.id } });
        } finally {
          render();
        }
      } }, 'Download')));
    return section('speech', 'Whisper model & microphone',
      h('p', { class: `result ${info.binary ? 'ok' : 'bad'}` }, info.binary
        ? `Engine: whisper.cpp (${info.binary})`
        : `whisper.cpp not found. ${app.data.platform === 'darwin' ? 'Install it with: brew install whisper-cpp' : 'Build or download whisper.cpp and set its path below.'}`),
      field('speech.binaryPath', 'whisper-cli path (optional)', 'text', { placeholder: 'auto-detect' }),
      h('p', { class: 'hint' }, 'Downloading a model needs the internet once. After that, transcription runs entirely on this computer and audio is never sent to your AI endpoint.'),
      h('ul', { class: 'models' }, list),
      progressNode,
      h('button', { onclick: async () => { const r = await call('speech:pickModel'); app.data.settings = r.settings; app.data.speech = r.speech; voice.sync(); render(); } },
        app.data.settings.speech.model === 'custom' ? `Custom model: ${app.data.settings.speech.customModelPath.split(/[\\/]/).pop()}` : 'Use a model file…'),
      h('div', { class: 'field' }, h('label', { for: 'microphone' }, 'Microphone'), microphone,
        app.data.settings.speech.voiceInput ? null : h('small', {}, 'Turn on Voice Input to list microphones.')),
      field('speech.language', 'Language code', 'text', { placeholder: 'auto', hint: 'For multilingual models, e.g. en, de, es.' }),
      field('speech.silenceMs', 'Pause that ends a sentence (ms)', 'number', { min: 300, max: 4000, step: 100 }),
      field('speech.sensitivity', 'Microphone sensitivity', 'range', { min: 0, max: 1, step: 0.05 }));
  }

  const permissionRow = (kind, label, status, detail) => h('li', {},
    h('div', {}, h('strong', {}, label), h('small', {}, detail || status)),
    h('span', { class: `tag ${status === 'granted' ? 'ok' : 'warn'}` }, status),
    status === 'granted' ? null : h('button', { onclick: async () => {
      app.data.permissions = await call('permissions:request', kind);
      await call('permissions:openSettings', kind);
      render();
    } }, 'Grant'));

  function privacy() {
    const p = app.data.permissions;
    return section('privacy', 'Privacy & permissions',
      field('automation.consentGiven', 'Allow desktop automation', 'toggle'),
      field('privacy.sendScreenshots', 'Send screenshots to the AI', 'toggle', { hint: 'Off: nothing on your screen is ever transmitted, and mouse actions are disabled.' }),
      field('privacy.watchScreen', 'Watch for screen changes locally', 'toggle', { hint: 'Low-resolution frames are compared in memory and discarded.' }),
      field('privacy.sampleIntervalMs', 'Sampling interval (ms)', 'number', { min: 500, max: 30000, step: 100 }),
      field('privacy.changeThreshold', 'Change threshold (fraction of screen)', 'number', { min: 0.0005, max: 0.5, step: 0.001 }),
      h('ul', { class: 'permissions' },
        permissionRow('screen', 'Screen recording', p.screen),
        permissionRow('microphone', 'Microphone', p.microphone),
        permissionRow('accessibility', 'Input automation', p.automation, p.automationDetail)),
      h('button', { onclick: async () => { app.data.permissions = await call('permissions:get'); render(); } }, 'Refresh status'),
      h('p', { class: 'hint' }, 'Screenshots and recordings are not saved. macOS may require restarting Freefall after granting a permission.'));
  }

  function render(focus) {
    if (focus) open.add(focus);
    const top = body.scrollTop;
    const d = app.data;
    body.replaceChildren(
      provider(),
      models(),
      speech(),
      section('input', 'Voice & text',
        field('speech.voiceInput', 'Voice Input', 'toggle', { hint: 'Off: the microphone is never opened.' }),
        field('speech.autoSend', 'Send speech immediately', 'toggle', { hint: 'Off: transcripts go into the text box so you can correct them.' })),
      section('desktop', 'Desktop automation',
        field('automation.confirmMode', 'Ask before acting', 'select', { options: [['consequential', 'Consequential actions'], ['every-action', 'Every action']] }),
        field('automation.moveDurationMs', 'Cursor movement time (ms)', 'number', { min: 0, max: 3000 }),
        field('automation.settleMs', 'Wait for the screen to settle (ms)', 'number', { min: 100, max: 10000 }),
        field('automation.maxSteps', 'Maximum steps per task', 'number', { min: 1, max: 100 }),
        field('automation.showTargets', 'Show action targets on screen', 'toggle'),
        field('automation.highlightMs', 'Highlight duration (ms)', 'number', { min: 500, max: 20000 }),
        field('automation.hidePanelDuringCapture', 'Hide this window in screenshots', 'toggle'),
        field('automation.takeoverThresholdPx', 'Mouse takeover threshold (px)', 'number', { min: 3, max: 200 })),
      section('cursor', 'Cursor release',
        field('cursor.autoRelease', 'Try to release a captured pointer', 'toggle', { hint: 'Sends the key below to the app once. OS protections are never bypassed.' }),
        field('cursor.releaseKey', 'Release key', 'select', { options: ['escape', 'enter', 'tab', 'f10', 'f11', 'f12'].map((k) => [k, k]) }),
        h('ul', { class: 'limits' }, d.permissions.limitations.map((l) => h('li', {}, l)))),
      privacy(),
      section('appearance', 'Appearance',
        field('appearance.theme', 'Theme', 'select', { options: [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']] }),
        field('appearance.alwaysOnTop', 'Keep on top', 'toggle'),
        field('appearance.reduceMotion', 'Reduce motion', 'toggle')),
      section('shortcuts', 'Keyboard shortcuts',
        field('shortcuts.stop', 'Emergency stop'),
        field('shortcuts.release', 'Release cursor'),
        field('shortcuts.pause', 'Pause / resume'),
        field('shortcuts.togglePanel', 'Show / hide Freefall'),
        field('shortcuts.listen', 'Mute / unmute microphone'),
        d.shortcutFailures.length ? h('p', { class: 'result bad' }, `Could not register: ${d.shortcutFailures.map((f) => f.accelerator).join(', ')}`) : null),
      section('about', 'About',
        h('p', {}, `Freefall ${d.version} · ${d.platform}`),
        h('p', { class: 'hint' }, 'An AI-assisted project. Speech is transcribed locally with Whisper (whisper.cpp). The AI can be wrong: review what it does.')));
    body.scrollTop = top;
    if (focus) $(`section-${focus}`)?.scrollIntoView({ block: 'start' });
  }

  return {
    render,
    progress({ percent }) {
      if (!progressNode) return;
      progressNode.hidden = percent < 0;
      progressNode.querySelector('progress').value = percent;
      progressNode.querySelector('span').textContent = `${percent}%`;
    }
  };
}
