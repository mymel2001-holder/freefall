'use strict';
// Each handler declares which argument points it needs and how to run them.

const single = (args) => [[args.display_id, args.x, args.y]];

const click = (button) => ({
  points: single,
  run: (adapter, args, [p], options) =>
    adapter.click({ ...p, button, count: args.click_count || 1, durationMs: options.moveDurationMs })
});

const move = {
  points: single,
  run: (adapter, args, [p], options) => adapter.move({ ...p, durationMs: args.duration_ms ?? options.moveDurationMs })
};

const drag = {
  points: (args) => [
    [args.display_id, args.from_x, args.from_y],
    [args.to_display_id || args.display_id, args.to_x, args.to_y]
  ],
  run: (adapter, args, [from, to], options) =>
    adapter.drag({ x: from.x, y: from.y, toX: to.x, toY: to.y, durationMs: options.moveDurationMs })
};

const DIRECTIONS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

const scroll = {
  points: single,
  run: (adapter, args, [p], options) => {
    const [x, y] = DIRECTIONS[args.direction];
    return adapter.scroll({ ...p, dx: x * args.amount, dy: y * args.amount, durationMs: options.moveDurationMs });
  }
};

module.exports = { click, move, drag, scroll };
