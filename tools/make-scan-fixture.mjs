#!/usr/bin/env node
// Make an image-only PDF (1-bit scans, no text layer) from grayscale PGM page images, for OCR fixtures:
//   pdftoppm -r 300 -gray -x 0 -y 0 -W 2480 -H 1480 advert.pdf crop      (a short excerpt of one page)
//   node tools/make-scan-fixture.mjs out.pdf crop-1.pgm [more.pgm …]
// Keep fixtures to short excerpts with no email addresses (the repo is public).
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const DPI = 300;
const [out, ...inputs] = process.argv.slice(2);
if (!out || !inputs.length) { console.error('usage: make-scan-fixture.mjs out.pdf page1.pgm [page2.pgm …]'); process.exit(2); }

function bitmap(file) {
  const b = readFileSync(file);
  const h = /^P5\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(b.toString('latin1', 0, 64));
  if (!h) throw new Error(`${file}: not a binary PGM (pdftoppm -gray without -png)`);
  const [W, H] = [Number(h[1]), Number(h[2])];
  const px = b.subarray(h[0].length);
  const row = Math.ceil(W / 8), bits = Buffer.alloc(row * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (px[y * W + x] >= 160) bits[y * row + (x >> 3)] |= 0x80 >> (x & 7);
  return { W, H, data: deflateSync(bits, { level: 9 }) };
}

const pages = inputs.map(bitmap);
const n = pages.length;
// Objects: 1 catalog, 2 pages, then per page: page, content, image.
const objs = [
  Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
  Buffer.from(`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${n} >>`),
];
pages.forEach(({ W, H, data }, i) => {
  const [pw, ph] = [((W * 72) / DPI).toFixed(2), ((H * 72) / DPI).toFixed(2)];
  const content = Buffer.from(`q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q\n`);
  objs.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${5 + i * 3} 0 R >> >> /Contents ${4 + i * 3} 0 R >>`));
  objs.push(Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('\nendstream')]));
  objs.push(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')]));
});
const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
const offs = [];
let pos = parts[0].length;
objs.forEach((o, i) => {
  const s = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
  offs.push(pos); pos += s.length; parts.push(s);
});
parts.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
const pdf = Buffer.concat(parts);
writeFileSync(out, pdf);
console.log(`${out}: ${n} page(s), ${pdf.length} bytes`);
