import { h } from './dom.mjs';

// A deliberately small Markdown subset that builds DOM nodes, so model output can
// never inject markup. Links are shown as text with their address and are not clickable.
const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*|\b_[^_\n]+_\b)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;

function inline(text) {
  const out = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    out.push(text.slice(last, match.index));
    const [whole, code, bold, italic, label, url] = match;
    if (code) out.push(h('code', {}, code.slice(1, -1)));
    else if (bold) out.push(h('strong', {}, bold.slice(2, -2)));
    else if (italic) out.push(h('em', {}, italic.slice(1, -1)));
    else out.push(h('span', { class: 'link', title: url }, `${label} (${url})`));
    last = match.index + whole.length;
  }
  out.push(text.slice(last));
  return out;
}

export function renderMarkdown(source) {
  const root = h('div', { class: 'markdown' });
  const lines = String(source).split('\n');
  let list = null;
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) root.append(h('p', {}, ...paragraph.flatMap((l, i) => [i ? h('br') : null, ...inline(l)])));
    paragraph = [];
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      flush();
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      root.append(h('pre', {}, h('code', {}, code.join('\n'))));
      continue;
    }
    const heading = /^#{1,4}\s+(.*)/.exec(line);
    const item = /^\s*(?:([-*])|(\d+)\.)\s+(.*)/.exec(line);
    if (heading) {
      flush();
      root.append(h('h4', {}, ...inline(heading[1])));
    } else if (item) {
      const tag = item[2] ? 'ol' : 'ul';
      if (!list || list.tagName.toLowerCase() !== tag) {
        flush();
        list = h(tag, item[2] ? { start: item[2] } : {});
        root.append(list);
      }
      list.append(h('li', {}, ...inline(item[3])));
    } else if (!line.trim()) {
      flush();
    } else {
      list = null;
      paragraph.push(line);
    }
  }
  flush();
  return root;
}
