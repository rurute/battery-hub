// Logitech receivers without a serial got a container id in their id (PR #551): the cards of their
// devices follow. Logitech receiver 046d:c547 in decimal: 1133:50503.
const test = require('node:test');
const assert = require('node:assert');
const { planSerialMoves } = require('../src/main/identity');

const child = (receiver, wpid) => ({ id: `1133:50503:${receiver}:${wpid}`, vendorId: 1133, productId: 50503, serialNumber: '', receiver: { slot: 1 }, channels: [] });
const card = (receiver, wpid, more = {}) => ({ id: `1133:50503:${receiver}:${wpid}`, driverId: 'hidpp', ...more });
const plan = (cards, live) => planSerialMoves(Object.fromEntries(cards.map((c) => [c.id, c])), live).map((m) => [m.from.id, m.to.id]);

test('cards from before the container id move to the same device on its receiver', () => {
  assert.deepEqual(plan([card('', '40a9'), card('', '4099')], [child('~3e68e8561842', '40a9'), child('~3e68e8561842', '4099')]), [
    ['1133:50503::40a9', '1133:50503:~3e68e8561842:40a9'],
    ['1133:50503::4099', '1133:50503:~3e68e8561842:4099'],
  ]);
});

test('and follow the receiver to another USB port', () => {
  assert.deepEqual(plan([card('~3e68e8561842', '40a9')], [child('~82ec72f8cda6', '40a9')]), [['1133:50503:~3e68e8561842:40a9', '1133:50503:~82ec72f8cda6:40a9']]);
});

test('no move when which is which cannot be told, or something else tells them apart', () => {
  const live = child('~3e68e8561842', '40a9');
  assert.deepEqual(plan([card('', '40a9')], [live, child('~82ec72f8cda6', '40a9')]), []); // two of one model
  assert.deepEqual(plan([card('', '40a9'), card('~111111111111', '40a9')], [live]), []); // two cards missing
  assert.deepEqual(plan([card('', '40a9'), card('~3e68e8561842', '40a9')], [live]), []); // it has a card
  assert.deepEqual(plan([card('', '40a9')], [child('~3e68e8561842', '4099')]), []); // another model
  assert.deepEqual(plan([card('XYZ', '40a9')], [live]), []); // a real serial
  assert.deepEqual(plan([card('', '40a9', { identity: 'logi:1:2' })], [live]), []); // joined by its own id instead
  assert.deepEqual(plan([card('', '40a9', { hidden: true })], [live]), []);
});
