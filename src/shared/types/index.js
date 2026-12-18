'use strict';
// JSDoc type definitions shared across the app. This module has no runtime code.

/**
 * @typedef {object} ToolCall
 * @property {string} id Model-supplied call identifier.
 * @property {string} name Registered tool name.
 * @property {Record<string, any>} args Parsed and validated arguments.
 * @property {string} [error] Set when the call failed parsing or validation.
 */

/**
 * @typedef {object} ActionResult
 * @property {string} actionId
 * @property {string} tool
 * @property {'success'|'failed'|'rejected'|'cancelled'} status
 *   "success" means the input was delivered, not that the goal was achieved.
 * @property {string} message
 */

/**
 * @typedef {object} Screenshot
 * @property {string} displayId
 * @property {number} width Image width in pixels (the model's coordinate space).
 * @property {number} height
 * @property {{x:number,y:number,width:number,height:number}} bounds Display bounds in desktop points.
 * @property {number} scaleFactor
 * @property {string} dataUrl JPEG data URL. Held in memory only.
 * @property {Uint8Array} signature Small grayscale thumbnail used for change detection.
 */

/**
 * @typedef {object} ChatResponse
 * @property {string} content
 * @property {Array<{id:string,type:'function',function:{name:string,arguments:string}}>} toolCalls
 * @property {string} [finishReason]
 */

/**
 * @typedef {'idle'|'thinking'|'observing'|'acting'|'awaiting_confirmation'|'paused'} AgentStatus
 */

/**
 * @typedef {object} AgentState
 * @property {AgentStatus} status
 * @property {boolean} desktopMode
 * @property {boolean} agentHasMouse
 * @property {string} detail
 */

module.exports = {};
