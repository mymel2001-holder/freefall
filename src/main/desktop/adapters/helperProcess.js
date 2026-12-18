'use strict';
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const readline = require('node:readline');

/** JSON-lines client for a long-lived input helper. Arguments are data, never code. */
class HelperProcess extends EventEmitter {
  constructor(command, args = []) {
    super();
    this.command = command;
    this.args = args;
    this.child = null;
    this.pending = new Map();
    this.nextId = 1;
  }

  #start() {
    if (this.child) return this.child;
    const child = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const fail = (message) => {
      if (this.child !== child) return;
      this.child = null;
      for (const { reject } of this.pending.values()) reject(Object.assign(new Error(message), { code: 'helper_exit' }));
      this.pending.clear();
    };
    child.on('error', (error) => fail(`Input helper could not start: ${error.message}`));
    child.on('exit', () => fail('Input helper stopped.'));
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.event) return this.emit(message.event);
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      if (message.ok) waiter.resolve(message);
      else waiter.reject(Object.assign(new Error(message.error || 'Input failed'), { code: message.code }));
    });
    this.child = child;
    return child;
  }

  request(op, payload = {}, timeoutMs = 30000) {
    const child = this.#start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.kill();
        reject(Object.assign(new Error('Input helper timed out.'), { code: 'timeout' }));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); }
      });
      child.stdin.write(`${JSON.stringify({ ...payload, id, op })}\n`);
    });
  }

  kill() {
    const child = this.child;
    if (!child) return;
    this.child = null;
    child.kill();
    for (const { reject } of this.pending.values()) reject(Object.assign(new Error('Cancelled.'), { code: 'cancelled' }));
    this.pending.clear();
  }
}

module.exports = { HelperProcess };
