// What docs/DEVICE.md (codila125/nova75) says a wired NOVA75 looks like, and the checks
// that compare a connected device against it. If anything here fails, the app stops:
// nothing is read or written.

export const EXPECTED = {
  vendorId: 0x0c45, // Sonix / Microdia
  productId: 0x800a, // shared by several Sonix-based AULA boards, so the name matters too
  // Chrome shows the USB product string ("AULA-NOVA75") on Windows and macOS. On Linux it
  // shows manufacturer + product ("SONiX AULA-NOVA75").
  productNames: ['AULA-NOVA75', 'SONiX AULA-NOVA75'],
  // ISP / bootloader mode used by the firmware updater. Never talk to it.
  bootloaderPids: [0x7140, 0x7141],
  config: { usagePage: 0xff13, input: 64, output: 64, feature: 64 },
  lcd: { usagePage: 0xff68, input: 64, output: 4096 },
};

const h = (n) => '0x' + n.toString(16).toUpperCase().padStart(4, '0');

function reportOk(list, bytes) {
  return list.length === 1 && list[0].id === 0 && list[0].bytes === bytes;
}
const reportStr = (list) => (list.length ? list.map((r) => `id ${r.id}, ${r.bytes} B`).join(' + ') : 'none');

function vendorCollection(info, page) {
  return info.collections.find((c) => c.usagePage === page);
}

/**
 * Compare interface descriptions (from hid.describe) with the documented NOVA75.
 * @returns {{verdict: 'none'|'match'|'variant'|'mismatch'|'bootloader', checks: Array, reasons: string[]}}
 */
export function evaluate(infos) {
  if (!infos.length) return { verdict: 'none', checks: [], reasons: [] };

  const checks = [];
  const add = (label, expected, actual, status) => checks.push({ label, expected, actual, status });
  const first = infos[0];

  // Every interface the browser returned must be the same physical product.
  const ids = new Set(infos.map((i) => `${i.vendorId}:${i.productId}:${i.productName}`));
  add('Single device selected', '1 device', `${ids.size} distinct`, ids.size === 1 ? 'pass' : 'fail');

  add('Vendor ID', h(EXPECTED.vendorId), h(first.vendorId), first.vendorId === EXPECTED.vendorId ? 'pass' : 'fail');

  const isBoot = first.vendorId === EXPECTED.vendorId && EXPECTED.bootloaderPids.includes(first.productId);
  add('Product ID', h(EXPECTED.productId), h(first.productId) + (isBoot ? ' (bootloader / ISP mode)' : ''),
    first.productId === EXPECTED.productId ? 'pass' : 'fail');

  const nameExact = EXPECTED.productNames.includes(first.productName);
  const nameNova = /nova\s*75/i.test(first.productName ?? '');
  add('Product name', EXPECTED.productNames.join(' or '), JSON.stringify(first.productName ?? ''),
    nameExact ? 'pass' : 'fail');

  const cfgs = infos.filter((i) => i.role === 'config');
  const lcds = infos.filter((i) => i.role === 'lcd');

  // Configuration interface: the one every command goes through.
  if (cfgs.length === 1) {
    const c = vendorCollection(cfgs[0], EXPECTED.config.usagePage);
    const ok = reportOk(c.feature, EXPECTED.config.feature) && reportOk(c.input, EXPECTED.config.input)
      && reportOk(c.output, EXPECTED.config.output);
    add(`Config interface (page ${h(EXPECTED.config.usagePage)})`,
      `feature id 0, 64 B · in id 0, 64 B · out id 0, 64 B`,
      `feature ${reportStr(c.feature)} · in ${reportStr(c.input)} · out ${reportStr(c.output)}`,
      ok ? 'pass' : 'fail');
  } else {
    add(`Config interface (page ${h(EXPECTED.config.usagePage)})`, 'exactly 1', `${cfgs.length} found`, 'fail');
  }

  // Screen interface: not used in version 1, but part of the documented layout.
  if (lcds.length === 1) {
    const c = vendorCollection(lcds[0], EXPECTED.lcd.usagePage);
    const ok = reportOk(c.input, EXPECTED.lcd.input) && reportOk(c.output, EXPECTED.lcd.output) && c.feature.length === 0;
    add(`Screen interface (page ${h(EXPECTED.lcd.usagePage)})`,
      'in id 0, 64 B · out id 0, 4096 B · no feature',
      `in ${reportStr(c.input)} · out ${reportStr(c.output)} · feature ${reportStr(c.feature)}`,
      ok ? 'pass' : 'fail');
  } else {
    add(`Screen interface (page ${h(EXPECTED.lcd.usagePage)})`, 'exactly 1', `${lcds.length} found`, 'fail');
  }

  add('Other interfaces (keyboard, media, mouse)', 'partly hidden by the browser',
    `${infos.filter((i) => i.role === 'other').length} visible`, 'info');

  const reasons = checks.filter((c) => c.status === 'fail').map((c) => `${c.label}: expected ${c.expected}, got ${c.actual}`);

  let verdict;
  if (isBoot) verdict = 'bootloader';
  else if (!reasons.length) verdict = 'match';
  else if (nameNova) verdict = 'variant'; // e.g. an ALT FN edition with a different name or layout

  else verdict = 'mismatch';

  return { verdict, checks, reasons };
}
