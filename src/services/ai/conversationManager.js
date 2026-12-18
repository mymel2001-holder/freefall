'use strict';

const OLD_SCREENSHOT = '[An earlier screenshot was here; it has been discarded.]';

/** In-memory conversation in chat-completions format. Only the newest screenshot is retained. */
class ConversationManager {
  constructor({ maxMessages = 60 } = {}) {
    this.maxMessages = maxMessages;
    this.messages = [];
  }

  addUser(text) {
    this.messages.push({ role: 'user', content: text });
    this.#trim();
  }

  addAssistant(content, toolCalls) {
    const message = { role: 'assistant', content: content || (toolCalls?.length ? null : '') };
    if (toolCalls?.length) message.tool_calls = toolCalls;
    this.messages.push(message);
  }

  addToolResult(toolCallId, content) {
    this.messages.push({ role: 'tool', tool_call_id: toolCallId, content });
  }

  addScreenshot(message) {
    this.dropScreenshots();
    this.messages.push({ ...message, isScreenshot: true });
  }

  dropScreenshots() {
    this.messages = this.messages.map((m) => (m.isScreenshot ? { role: 'user', content: OLD_SCREENSHOT } : m));
  }

  hasImage() {
    return this.messages.some((m) => m.isScreenshot);
  }

  build(systemPrompt) {
    return [{ role: 'system', content: systemPrompt }, ...this.messages.map(({ isScreenshot, ...m }) => m)];
  }

  clear() {
    this.messages = [];
  }

  // Cut only at real user messages so tool calls never lose their results.
  #trim() {
    while (this.messages.length > this.maxMessages) {
      const next = this.messages.findIndex((m, i) => i > 0 && m.role === 'user' && typeof m.content === 'string' && m.content !== OLD_SCREENSHOT);
      if (next < 0) break;
      this.messages.splice(0, next);
    }
  }
}

module.exports = { ConversationManager, OLD_SCREENSHOT };
