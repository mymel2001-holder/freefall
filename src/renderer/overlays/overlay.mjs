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

/** Smooth path through every point (Catmull-Rom converted to cubic Béziers). */
function curve(p) {
  return p.slice(1).reduce((d, end, i) => {
    const [before, start, after] = [p[i - 1] ?? p[i], p[i], p[i + 2] ?? end];
    return `${d} C${start.x + (end.x - before.x) / 6},${start.y + (end.y - before.y) / 6} ${end.x - (after.x - start.x) / 6},${end.y - (after.y - start.y) / 6} ${end.x},${end.y}`;
  }, `M${p[0].x},${p[0].y}`);
}

const straight = (p) => `M${p.map((q) => `${q.x},${q.y}`).join(' L')}`;

function drawShape(group, { shape, points }) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  if (shape === 'rectangle') el('rect', { class: 'ring', ...box, rx: 4 }, group);
  else if (shape === 'ellipse') el('ellipse', { class: 'ring', cx: box.x + box.width / 2, cy: box.y + box.height / 2, rx: box.width / 2, ry: box.height / 2 }, group);
  else {
    let d = shape === 'curve' ? curve(points) : straight(points);
    if (shape === 'polygon') d += ' Z';
    if (shape === 'arrow') {
      const tip = points.at(-1);
      const from = points.at(-2);
      const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
      const barb = (turn) => ({ x: tip.x - 16 * Math.cos(angle + turn), y: tip.y - 16 * Math.sin(angle + turn) });
      d += ` ${straight([barb(0.5), tip, barb(-0.5)])}`;
    }
    el('path', { class: 'ring', d }, group);
  }
  return { x: box.x, y: box.y + box.height };
}

const clearTargets = () => stage.querySelectorAll('.target').forEach((n) => n.remove());

window.freefall.onEvent((event) => {
  stage.classList.toggle('still', !!event.reduceMotion);
  if (event.type === 'clear-target') return clearTargets();
  const { x, y } = event.point;
  const group = el('g', { class: `mark ${event.type}` }, stage);
  if (event.type === 'shape') {
    const corner = drawShape(group, event);
    label(group, corner.x - 8, corner.y + 4, event.label);
    fade(group, event.durationMs);
    return undefined;
  }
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
