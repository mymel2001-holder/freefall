const NS = 'http://www.w3.org/2000/svg';
const stage = document.getElementById('stage');

function el(tag, attributes = {}, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent?.append(node);
  return node;
}

function label(parent, x, y, text) {
  if (!text) return;
  const group = el('g', {}, parent);
  const node = el('text', { class: 'label', x: x + 8, y: y + 16 }, group);
  node.textContent = text.slice(0, 80);
  const box = node.getBBox();
  group.insertBefore(el('rect', { class: 'label-bg', x: box.x - 8, y: box.y - 4, width: box.width + 16, height: box.height + 8, rx: 6 }), node);
  // Keep the label on screen.
  const overflow = box.x + box.width + 16 - window.innerWidth;
  if (overflow > 0) group.setAttribute('transform', `translate(${-overflow},0)`);
}

function fade(node, after) {
  setTimeout(() => node.classList.add('out'), after);
  setTimeout(() => node.remove(), after + 600);
}

const clearTargets = () => stage.querySelectorAll('.target').forEach((n) => n.remove());

window.freefall.onEvent((event) => {
  stage.classList.toggle('still', !!event.reduceMotion);
  if (event.type === 'clear-target') return clearTargets();
  const { x, y } = event.point;
  const group = el('g', { class: `mark ${event.type}` }, stage);
  if (event.type === 'circle') {
    el('circle', { class: 'ring', cx: x, cy: y, r: event.radius }, group);
    label(group, x - 8, y + event.radius + 4, event.label);
    fade(group, event.durationMs);
    return undefined;
  }
  clearTargets();
  stage.append(group);
  if (event.to) {
    el('path', { class: 'path', d: `M${x},${y} L${event.to.x},${event.to.y}` }, group);
    el('circle', { class: 'ring', cx: event.to.x, cy: event.to.y, r: 14 }, group);
  }
  el('circle', { class: 'ring', cx: x, cy: y, r: 16 }, group);
  el('path', { class: 'pointer', d: `M${x},${y} l0,19 l5,-5 l4,9 l4,-2 l-4,-8 l7,-0.5 z` }, group);
  label(group, x + 14, y + 14, event.label);
  fade(group, 2500);
  return undefined;
});
