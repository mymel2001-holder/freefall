'use strict';

const typeText = {
  keyboard: true,
  points: () => [],
  run: (adapter, args) => adapter.type({ text: args.text })
};

const pressKey = {
  keyboard: true,
  points: () => [],
  run: (adapter, args) => adapter.key({ key: args.key, modifiers: args.modifiers || [] })
};

module.exports = { typeText, pressKey };
