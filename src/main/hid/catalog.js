const HID = require('node-hid');
const RAZER_DEVICES = require('./drivers/razer-devices');

// Some devices give Windows no product name (Razer's Mouse Dock Pro and DeathAdder V3 Pro dongle, #336
// #259). For Razer ids the name comes from the list the Razer driver reads them by.
function fallbackName(info) {
  const razer = info.vendorId === 0x1532 && RAZER_DEVICES.find(([pid]) => pid === info.productId);
  if (!razer) return 'Unknown device';
  return `Razer ${razer[2].replace(/\b\w/g, (c) => c.toUpperCase())}`;
}

// A single physical product shows up as several HID "collections" (interfaces).
// Group them by vendor+product+serial so the rest of the app deals with one
// logical device that has several usage-page "channels" underneath it.
async function listLogicalDevices() {
  const raw = await HID.devicesAsync();
  const groups = new Map();

  for (const info of raw) {
    const key = `${info.vendorId}:${info.productId}:${info.serialNumber || ''}`;
    if (!groups.has(key)) {
      groups.set(key, {
        id: key,
        vendorId: info.vendorId,
        productId: info.productId,
        product: ((info.product || '').trim() || fallbackName(info)).replace(/_/g, ' '),
        manufacturer: info.manufacturer || '',
        serialNumber: info.serialNumber || '',
        channels: [],
      });
    }
    groups.get(key).channels.push({
      path: info.path,
      usagePage: info.usagePage,
      usage: info.usage,
      interface: info.interface,
    });
  }

  shareSerialless(groups);
  return Array.from(groups.values());
}

// Windows sometimes fails to read the serial number on one collection of a device and not on the
// others, so that collection lands in a group of its own, with no serial. Issue #536: a Razer
// DeathAdder V2 X HyperSpeed's group had every collection but the mouse one, the only one Razer's
// request goes to. When exactly one group of the same device has a serial, it gets the serialless
// group's collections too. The serialless group stays, so a card made from it keeps working.
function shareSerialless(groups) {
  const all = Array.from(groups.values());
  for (const bare of all.filter((g) => !g.serialNumber)) {
    const named = all.filter((g) => g !== bare && g.serialNumber && g.vendorId === bare.vendorId && g.productId === bare.productId);
    if (named.length !== 1) continue;
    const [into] = named;
    const has = (c) => into.channels.some((o) => o.path === c.path
      || (o.usagePage === c.usagePage && o.usage === c.usage && o.interface === c.interface));
    for (const c of bare.channels) if (!has(c)) into.channels.push({ ...c });
  }
}

// Several collections can share a usage page (a mouse has keyboard, mouse and system-control
// collections on page 0x01), so match on usage as well when it's known. Profiles saved before
// usage was recorded fall back to the first collection on the page.
function findChannel(logicalDevice, usagePage, usage) {
  const onPage = logicalDevice.channels.filter((c) => c.usagePage === usagePage);
  return onPage.find((c) => c.usage === usage) || onPage[0];
}

module.exports = { fallbackName, listLogicalDevices, findChannel, shareSerialless };
