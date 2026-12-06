#!/usr/bin/env node
// Phase 17: precision of OpenAlex "estimated faculty" per topic, from your marks (tools/supervisors-label/label.mjs).
//   node tools/supervisors-label/report.mjs            the table
//   node tools/supervisors-label/report.mjs --write    also records, per topic, only {sampled, precision} in
//                                                      config/supervisors.yaml openalex.precision, and sets
//                                                      openalex.ship to the complete topics at 0.8 or more
//   node tools/supervisors-label/report.mjs --pack     encrypts marks.json with your key and prints the command that
//                                                      stores it as an artifact (.github/workflows/supervisors-marks.yml)
//   node tools/supervisors-label/report.mjs --unpack <marks.enc.b64>   decrypts a downloaded copy to stdout
// The key: ~/.config/academic-jobs/marks.key (created on the first --pack, mode 600). It never leaves your machine.
import { readFile, writeFile, mkdir, access, chmod } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LABEL_DIR, readJson, precisionByTopic, MIN_PRECISION } from './common.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const KEY_FILE = process.env.SUP_MARKS_KEY ?? path.join(os.homedir(), '.config/academic-jobs/marks.key');
const ENC = ['enc', '-aes-256-cbc', '-pbkdf2', '-iter', '600000', '-md', 'sha256'];

/** Encrypt a buffer with the key file: openssl's salted format, base64. */
export function pack(buf, keyFile = KEY_FILE) {
  return execFileSync('openssl', [...ENC, '-salt', '-pass', `file:${keyFile}`], { input: buf }).toString('base64');
}
/** Decrypt pack()'s output. */
export function unpack(b64, keyFile = KEY_FILE) {
  return execFileSync('openssl', [...ENC, '-d', '-pass', `file:${keyFile}`], { input: Buffer.from(b64.replace(/\s+/g, ''), 'base64') });
}

/**
 * config/supervisors.yaml with openalex.precision and openalex.ship replaced (the rest of the file, comments included,
 * kept as it is). Only counts and precision: no names, no IDs, no marks.
 */
export function withPrecision(yamlText, table) {
  const ids = Object.keys(table).sort();
  const prec = ids.length
    ? `  precision:\n${ids.map((id) => `    ${id}: { sampled: ${table[id].sampled}, precision: ${table[id].precision == null ? 'null' : Math.round(table[id].precision * 1000) / 1000} }`).join('\n')}\n`
    : '  precision: {}\n';
  const ship = `  ship: [${ids.filter((id) => table[id].passes).join(', ')}]\n`;
  let out = yamlText.replace(/^  precision:.*\n(?:    .*\n)*/m, prec);
  out = out.replace(/^  ship:.*\n/m, ship);
  if (out === yamlText && !yamlText.includes(prec)) throw new Error('openalex.precision / openalex.ship not found in config/supervisors.yaml');
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--unpack') {
    process.stdout.write(unpack(await readFile(argv[1], 'utf8')));
    process.exit(0);
  }
  const sample = await readJson('openalex-sample.json', null);
  if (!sample) throw new Error(`No openalex-sample.json in ${LABEL_DIR}`);
  const marks = await readJson('marks.json', {});
  const table = precisionByTopic(sample, marks);
  const pct = (x) => (x == null ? '–' : `${Math.round(x * 100)}%`);
  console.log(`Sample of ${sample.built} (seed ${sample.seed}, lead share >= ${sample.lead}); "can't tell" counts as not; ships at ${pct(MIN_PRECISION)}.\n`);
  console.log('| Topic | Checked | Faculty/permanent | Not | Can\'t tell | Precision | Ships | (info) lead >= 0.33 | (info) lead >= 0.5 |');
  console.log('|---|---:|---:|---:|---:|---:|---|---:|---:|');
  for (const [id, t] of Object.entries(table).sort()) {
    console.log(`| ${id} | ${t.marked} of ${t.sampled} | ${t.f} | ${t.n} | ${t.u} | ${pct(t.precision)} | ${t.passes ? 'yes' : t.complete ? 'no' : 'not finished'} | ${pct(t.atLead[0.33].precision)} (${t.atLead[0.33].n}) | ${pct(t.atLead[0.5].precision)} (${t.atLead[0.5].n}) |`);
  }
  if (argv.includes('--write')) {
    const f = path.join(ROOT, 'config/supervisors.yaml');
    await writeFile(f, withPrecision(await readFile(f, 'utf8'), table));
    console.log('\nconfig/supervisors.yaml: openalex.precision and openalex.ship written.');
  }
  if (argv.includes('--pack')) {
    const have = await access(KEY_FILE).then(() => true, () => false);
    if (!have) {
      await mkdir(path.dirname(KEY_FILE), { recursive: true });
      await writeFile(KEY_FILE, execFileSync('openssl', ['rand', '-base64', '48']), { mode: 0o600 });
      await chmod(KEY_FILE, 0o600);
      console.log(`\nNew key: ${KEY_FILE} (back it up: without it the artifact can't be read).`);
    }
    const b64 = pack(await readFile(path.join(LABEL_DIR, 'marks.json')));
    console.log(`\nEncrypted marks: ${b64.length} characters. To keep them as an artifact (90 days):\n`);
    console.log(`gh workflow run supervisors-marks.yml --ref main -f label="phase 17 marks ${new Date().toISOString().slice(0, 10)}" -f marks='${b64}'`);
  }
}
