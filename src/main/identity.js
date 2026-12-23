// One physical device can show up several ways: a DualSense on its cable and over Bluetooth, or a
// Bluetooth mouse both as a HID device and through Windows. Each is a "route" to the same card.
//
// The Bluetooth address is the proof they are the same device. It is in the HID serial number on
// Bluetooth and in the Windows device id, and PlayStation controllers report it over USB too.
const ADDRESS = /^[0-9a-f]{12}$/;
const RECEIVER_CHILD = /^[^:]*:[^:]*:[^:]*:[0-9a-f]{4}$/; // receiver id + wireless PID

// A serial some makers put on every unit instead of a real one: one digit twelve times over. It has an
// address's shape but says nothing about which device it is.
const PLACEHOLDER = /^(.)\1{11}$/;
const isPlaceholder = (text) => PLACEHOLDER.test(text);

const address = (text) => (ADDRESS.test(text) && !isPlaceholder(text) ? `mac:${text}` : null);

function identityOf(device) {
  // One saved before placeholders were left out counts as none.
  if (device.identity && !isPlaceholder(String(device.identity).replace(/^mac:/, ''))) return device.identity;
  const id = String(device.id || '').toLowerCase();
  // A device on a Lightspeed receiver shares the receiver's serial with its neighbours, so the
  // serial says nothing about which device it is.
  if (RECEIVER_CHILD.test(id)) return null;
  const windows = /dev_([0-9a-f]{12})/.exec(id) || /^ble:([0-9a-f]{12})$/.exec(id);
  if (windows) return `mac:${windows[1]}`;
  const serial = device.serialNumber === undefined ? id.split(':')[2] || '' : device.serialNumber.toLowerCase();
  return address(serial);
}

// The USB vendor in a card's or device's id, or null (Windows' own entries have none).
const vendorOf = (thing) => (/^(\d+):\d+:/.exec(String(thing.id || '')) || [])[1] || null;
// False when both name their maker and it isn't the same one: two such devices are never one, whatever
// their serials say.
function sameMaker(a, b) {
  const [x, y] = [vendorOf(a), vendorOf(b)];
  return !x || !y || x === y;
}

const isWindowsRoute = (id) => /^(bt|ble|xinput|audio):/.test(id);

// Ways to read a card, best first: a direct read beats what Windows last remembered.
function routesOf(card) {
  const routes = [{ id: card.id, driverId: card.driverId, profile: card.profile || null }, ...(card.links || [])];
  return routes.sort((a, b) => Number(isWindowsRoute(a.id)) - Number(isWindowsRoute(b.id)));
}

// The card that survives a merge keeps the user's name, then the longest history.
function keeperOf(cards) {
  const score = (c) => (c.customName ? 1e6 : 0) + (c.history || []).length;
  return cards.reduce((best, c) => (score(c) > score(best) ? c : best));
}

// Cards that are really one device: [{ keep, drop: [cards] }]
function planMerges(devices) {
  const groups = new Map();
  for (const card of Object.values(devices)) {
    const identity = identityOf(card);
    if (!identity) continue;
    if (!groups.has(identity)) groups.set(identity, []);
    groups.get(identity).push(card);
  }
  const plans = [];
  for (const group of groups.values()) {
    // Two makers on one address: that address isn't proof of anything, so only cards of one maker join.
    const makers = [...new Set(group.map(vendorOf).filter(Boolean))];
    const sets = makers.length > 1 ? makers.map((m) => group.filter((c) => vendorOf(c) === m)) : [group];
    for (const cards of sets) {
      if (cards.length < 2) continue;
      const keep = keeperOf(cards);
      plans.push({ keep, drop: cards.filter((c) => c !== keep) });
    }
  }
  return plans;
}

// A Lightspeed receiver's card from before its devices got cards of their own goes to the device it
// was reading: the one in the lowest slot. [{ from: card, to: live device }]
function planReceiverMoves(devices, live) {
  const cards = Object.values(devices);
  const moves = [];
  for (const parent of live.filter((d) => d.expanded)) {
    const card = devices[parent.id];
    if (!card || card.driverId !== 'hidpp') continue;
    const children = live.filter((d) => d.receiver && d.id.startsWith(`${parent.id}:`));
    if (!children.length) continue;
    const first = children.reduce((a, b) => (b.receiver.slot < a.receiver.slot ? b : a));
    if (cards.some((c) => routesOf(c).some((r) => r.id === first.id))) continue; // it has a card already
    moves.push({ from: card, to: first });
  }
  return moves;
}

// A card's id is vendor:product:serial. Some devices come back under another serial (issue #424: a ROG
// OMNI RECEIVER card said "not connected" while the same receiver showed up in Add device as new, and
// adding it again made a second card, over and over). Only the serial differs, so the card moves to the
// connected device when it is the only one of that vendor and product, no card has it, and no other card
// of that model is missing too (then which is which can't be told). Devices told apart by an identity
// (a Bluetooth address, a receiver slot) never move this way. [{ from: card, to: live device }]
//
// A receiver without a serial is told apart by its Windows container id (~..., catalog.js), which it
// didn't have before and which changes with the USB port. Its devices' ids start with the receiver's,
// so their cards follow it by the same rules, for the same wireless PID.
const SERIALLESS_CHILD = /^(\d+:\d+):(?:~[0-9a-f]+)?:([0-9a-f]{4})$/;
const childKey = (id) => {
  const m = SERIALLESS_CHILD.exec(String(id));
  return m && `${m[1]}:${m[2]}`;
};
function planSerialMoves(devices, live) {
  const cards = Object.values(devices);
  const claimed = new Set(cards.flatMap((c) => routesOf(c).map((r) => r.id)));
  const liveIds = new Set(live.map((d) => d.id));
  const missing = cards.filter((c) => !c.hidden && !liveIds.has(c.id) && /^\d+:\d+:[^:]*$/.test(String(c.id)) && !identityOf(c));
  const moves = [];
  for (const card of missing) {
    const [vendorId, productId] = String(card.id).split(':').map(Number);
    if (missing.some((c) => c !== card && c.id.startsWith(`${vendorId}:${productId}:`))) continue;
    const same = live.filter((d) => d.vendorId === vendorId && d.productId === productId && !d.receiver);
    if (same.length !== 1 || claimed.has(same[0].id) || identityOf(same[0])) continue;
    moves.push({ from: card, to: same[0] });
    claimed.add(same[0].id);
  }
  const children = cards.filter((c) => !c.hidden && !liveIds.has(c.id) && childKey(c.id) && !identityOf(c));
  for (const card of children) {
    const key = childKey(card.id);
    if (children.some((c) => c !== card && childKey(c.id) === key)) continue;
    const same = live.filter((d) => d.receiver && childKey(d.id) === key);
    if (same.length !== 1 || claimed.has(same[0].id)) continue;
    moves.push({ from: card, to: same[0] });
    claimed.add(same[0].id);
  }
  return moves;
}

module.exports = { sameMaker, identityOf, address, routesOf, planMerges, planReceiverMoves, planSerialMoves };
