import { $, h } from '../components/dom.mjs';
import { renderMarkdown } from '../components/markdown.mjs';

export function createChat({ onAction }) {
  const list = $('messages');
  const nodes = new Map();
  const streams = new Map();
  let empty = null;
  let lastUser = '';

  const atBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  const scroll = () => { list.scrollTop = list.scrollHeight; };

  function content(message) {
    const parts = [];
    if (message.finished) parts.push(h('div', { class: `tag ${message.verified ? 'ok' : 'warn'}` }, message.verified ? '✓ Task complete · verified on screen' : 'Task finished · not visually verified'));
    if (message.question) parts.push(h('div', { class: 'tag' }, 'Question for you'));
    parts.push(message.role === 'user' ? h('p', {}, message.text) : renderMarkdown(message.text));
    if (message.role === 'user') parts.push(h('button', { class: 'edit text', title: 'Edit and resend', onclick: () => onAction(message.text) }, 'Edit'));
    return parts;
  }

  function add(message) {
    const stick = atBottom() || message.role === 'user';
    empty?.remove();
    const node = h('article', { class: `message ${message.role}${message.error ? ' error' : ''}` }, ...content(message));
    list.append(node);
    nodes.set(message.id, node);
    if (message.role === 'user') lastUser = message.text;
    if (stick) scroll();
  }

  return {
    add,
    delta(id, text) {
      const body = (streams.get(id) || '') + text;
      streams.set(id, body);
      if (!nodes.has(id)) return add({ id, role: 'assistant', text: body });
      const stick = atBottom();
      nodes.get(id).replaceChildren(renderMarkdown(body));
      if (stick) scroll();
    },
    clear() {
      list.replaceChildren(...(empty ? [empty] : []));
      nodes.clear();
      streams.clear();
      lastUser = '';
    },
    setEmptyState(node) {
      empty?.remove();
      empty = node;
      if (!nodes.size) list.append(node);
    },
    lastUserText: () => lastUser
  };
}
