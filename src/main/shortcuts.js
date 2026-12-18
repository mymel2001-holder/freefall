'use strict';

/** Registers global shortcuts and reports the ones the OS refused. */
function registerShortcuts(globalShortcut, bindings, actions) {
  globalShortcut.unregisterAll();
  const failed = [];
  for (const [name, accelerator] of Object.entries(bindings)) {
    if (!accelerator || !actions[name]) continue;
    let ok = false;
    try { ok = globalShortcut.register(accelerator, actions[name]); } catch { /* invalid accelerator */ }
    if (!ok) failed.push({ name, accelerator });
  }
  return failed;
}

module.exports = { registerShortcuts };
