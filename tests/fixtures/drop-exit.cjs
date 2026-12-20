// Simulate a missing exit notification in the delegate subprocess only.
// The real agent fixture can still be killed, and taskkill events pass through.
const { ChildProcess } = require('node:child_process');
const emit = ChildProcess.prototype.emit;
ChildProcess.prototype.emit = function (event, ...args) {
  if (event === 'exit' && this.spawnargs.includes(process.env.USTA_CODEX_BIN)) return false;
  return emit.call(this, event, ...args);
};
