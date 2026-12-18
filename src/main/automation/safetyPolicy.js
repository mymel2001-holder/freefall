'use strict';
// Local checks that do not rely on the model being honest. They are heuristics:
// they reduce risk, they cannot recognise every consequential click.

const TERMINAL_APPS = /(terminal|iterm|warp|alacritty|kitty|wezterm|ghostty|hyper|powershell|cmd\.exe|command prompt|konsole|xterm|script editor|automator)/i;
const CONSEQUENTIAL = /\b(send|submit|post|publish|share|delete|remove|erase|discard|trash|empty|format|buy|purchase|pay|order|checkout|subscribe|transfer|install|uninstall|sign ?out|log ?out|shut ?down|restart|reset|password|security|permission|privacy|firewall|allow|grant|approve)\b/i;
const MESSAGING_APPS = /(mail|messages|slack|discord|teams|outlook|whatsapp|telegram|signal)/i;

function isSecureField(state) {
  const focused = state.focused || {};
  return !!state.secureInput || /secure|password/i.test(`${focused.role || ''} ${focused.subrole || ''}`);
}

/**
 * @returns {{block?: string, confirm?: string}}
 */
function assess({ name, args, state, confirmMode, ownPids }) {
  const description = args.target_description || '';
  const keyboard = name === 'type_text' || name === 'press_key';
  if (keyboard) {
    if (isSecureField(state)) return { block: 'A password or secure field is focused. The user must type there themselves.' };
    if (TERMINAL_APPS.test(`${state.app || ''} ${state.bundleId || ''}`)) {
      return { block: 'Keyboard input into terminals and script editors is disabled, so model output can never run as a command.' };
    }
    if (ownPids?.has(state.focused?.pid)) {
      return { block: 'The Freefall window has keyboard focus. Click the target field first.' };
    }
  }

  const modifiers = new Set(args.modifiers || []);
  const primary = modifiers.has('cmd') || modifiers.has('ctrl');
  const reasons = [];
  if (args.consequential) reasons.push('the model flagged it as consequential');
  if (name !== 'scroll' && name !== 'mouse_move' && CONSEQUENTIAL.test(description)) reasons.push('the target looks consequential');
  if (name === 'press_key') {
    if ((args.key === 'delete' || args.key === 'backspace') && (primary || modifiers.has('shift'))) reasons.push('this shortcut can delete items');
    if ((args.key === 'q' || args.key === 'w') && primary) reasons.push('this shortcut closes windows or apps');
    if (args.key === 'enter' && (primary || MESSAGING_APPS.test(state.app || ''))) reasons.push('Enter may send a message');
  }
  if (name === 'type_text' && args.text.includes('\n') && MESSAGING_APPS.test(state.app || '')) reasons.push('a line break may send the message');
  if (confirmMode === 'every-action') reasons.push('you asked to approve every action');
  return reasons.length ? { confirm: reasons.join('; ') } : {};
}

module.exports = { assess, isSecureField };
