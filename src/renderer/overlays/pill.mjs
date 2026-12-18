const api = window.freefall;
const byId = (id) => document.getElementById(id);
let state = { status: 'idle', detail: '' };
let control = 'user';

function show() {
  const who = control === 'agent' ? 'AI has the mouse' : control === 'captured' ? 'Pointer captured' : 'You have the mouse';
  byId('dot').className = `dot ${control}`;
  byId('status').textContent = `${who} · ${state.detail || state.status.replace('_', ' ')}`;
  byId('pause').textContent = state.status === 'paused' ? 'Resume' : 'Pause';
}

api.onEvent((event) => {
  if (event.type === 'state') state = event.state;
  if (event.type === 'control') control = event.control;
  show();
});
byId('pause').addEventListener('click', () => api.invoke(state.status === 'paused' ? 'agent:resume' : 'agent:pause'));
byId('stop').addEventListener('click', () => api.invoke('agent:stop'));
