'use strict';
// hid-client.js with a stand-in worker process: a read that never comes back must not keep its device
// dead until the app restarts.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');
const { EventEmitter } = require('node:events');

const workers = [];
class Worker extends EventEmitter {
  constructor() { super(); this.killed = false; workers.push(this); }
  postMessage(msg) {
    const { id, cmd, args } = msg;
    const reply = (m) => setImmediate(() => { if (!this.killed) this.emit('message', { id, ...m }); });
    if (cmd === 'enumerate') return reply({ ok: true, result: [] });
    if (cmd === 'capture') return; // runs until the test ends
    if (args[1].stuck()) return; // never answers
    reply(args[1].fails ? { ok: false, error: 'mouse is off' } : { ok: true, result: { capacity: 50 } });
  }
  kill() { this.killed = true; } // no exit event: a stuck process may take long to end
}
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { utilityProcess: { fork: () => new Worker() } };
  return load.call(this, request, ...rest);
};
const client = require('../src/main/hid/hid-client');
Module._load = load;
console.error = () => {};

const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
// Reads the device and lets its timeout pass; resolves to the level or the error text.
async function read(t, device) {
  const result = client.readBattery('tabled', device).then((r) => r.capacity, (e) => e.message);
  await flush();
  t.mock.timers.tick(12000);
  await flush();
  return result;
}

test('two reads that never come back replace the worker, and the device reads again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const first = { id: 'stuck-1' };
  const device = { ...first, stuck: () => workers.length === 1 }; // only stuck in the first worker
  assert.equal(await read(t, device), 'readBattery timed out');
  assert.equal(workers.length, 1);
  assert.equal(await read(t, device), 'readBattery timed out');
  assert.equal(workers[0].killed, true);
  assert.equal(await read(t, device), 50);
  assert.equal(workers.length, 2);
});

test('another device being read when the worker is replaced is read again at once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const start = workers.length;
  const bad = { id: 'stuck-2', stuck: () => true };
  await read(t, bad);
  const p = client.readBattery('tabled', bad).catch(() => {});
  await flush();
  t.mock.timers.tick(6000);
  const other = client.readBattery('tabled', { id: 'fine', stuck: () => workers.length === start });
  await flush();
  t.mock.timers.tick(6000);
  await p;
  assert.equal((await other).capacity, 50);
  assert.equal(workers.length, start + 1);
});

test('a device that stays stuck restarts the reader less and less often', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const bad = { id: 'stuck-3', stuck: () => true };
  const start = workers.length;
  for (let i = 0; i < 30; i++) await read(t, bad);
  assert.ok(workers.length - start <= 4, `${workers.length - start} restarts in 30 reads`);
});

test('a device that answers with an error is not stuck', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await read(t, { id: 'fine', stuck: () => false });
  const start = workers.length;
  let n = 0;
  const device = { id: 'sometimes', stuck: () => n++ % 2 === 0, fails: true };
  for (let i = 0; i < 8; i++) await read(t, device);
  assert.equal(workers.length, start);
});

test('a calibration scan is not cut short by a stuck device', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  client.capture({ id: 'x' }).catch(() => {});
  await flush();
  const current = workers[workers.length - 1];
  const bad = { id: 'stuck-4', stuck: () => true };
  await read(t, bad);
  await read(t, bad);
  assert.equal(current.killed, false);
  client.stop();
});
