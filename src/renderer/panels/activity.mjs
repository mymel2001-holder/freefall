import { $, h } from '../components/dom.mjs';

const LABELS = {
  instruction: 'You', response: 'AI', screenshot: 'Screen', requested: 'Requested',
  action: 'Action', verification: 'Verify', warning: 'Warning', error: 'Error'
};

export function createActivity() {
  const list = $('activity-list');
  return {
    add(entry) {
      const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
      list.append(h('li', { class: `${entry.kind} ${entry.status || ''}` },
        h('time', {}, new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })),
        h('span', { class: 'kind' }, LABELS[entry.kind] || entry.kind),
        h('span', { class: 'text-body' }, entry.text.replace(/\*\*|`/g, ''), entry.status ? h('em', {}, ` ${entry.status}`) : null)));
      while (list.children.length > 500) list.firstChild.remove();
      if (stick) list.scrollTop = list.scrollHeight;
    },
    clear() { list.replaceChildren(); }
  };
}
