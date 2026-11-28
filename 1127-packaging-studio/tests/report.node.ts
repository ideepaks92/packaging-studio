// The study report's PDF writer: WinAnsi text with the right Helvetica widths, a cross-reference
// table that points at every object, compressed page contents, JPEG pictures, and a summary page
// plus one page per config. (Open the written file in a viewer to see it; qpdf --check if you have it.)
// Usage: node tests/run-cad.mjs tests/report.node.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {unzlibSync} from 'fflate';
import {winAnsi, textWidth, fitText, wrapText, jpegSize} from '../src/io/pdf';
import {buildReport, type ReportVariant} from '../src/io/report';

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, info = '') => { console.log(ok ? 'PASS' : 'FAIL', name, info); ok ? pass++ : fail++; };

// ---------- text ----------
check('WinAnsi: ASCII as is, Latin-1 and typographic characters by their codes',
  winAnsi('Aé×°—…•').join() === [65, 0xe9, 0xd7, 0xb0, 0x97, 0x85, 0x95].join());
check('WinAnsi: what it lacks is written another way (≥, −, ✓) or as ?',
  String.fromCharCode(...winAnsi('≥ 3 − 1✓')) === '>= 3 - 1' && String.fromCharCode(...winAnsi('漢')) === '?');
check('Helvetica widths: "Hello" is 22.78 pt at 10 pt, bold 24.45 pt',
  Math.abs(textWidth('Hello', 10) - 22.78) < 0.01 && Math.abs(textWidth('Hello', 10, true) - 24.45) < 0.01, `(${textWidth('Hello', 10)}, ${textWidth('Hello', 10, true)})`);
const cut = fitText('Bigger battery and a slimmer phone', 10, false, 80);
check(`long text is cut with an ellipsis to fit ("${cut}")`, cut.endsWith('…') && textWidth(cut, 10, false) <= 80);
const lines = wrapText('Battery and Charging coil are 0.3 mm apart (need 0.5) in the slim variant', 9, false, 120);
check(`text wraps between words in ${lines.length} lines`, lines.length > 1 && lines.every(l => textWidth(l, 9, false) <= 120));

// ---------- a JPEG ----------
// An 8 × 6 px JPEG (made with PIL).
const JPEG = Uint8Array.from(Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAGAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCzRRRXwR9sf//Z', 'base64'));
const js = jpegSize(JPEG);
check('the size of a JPEG is read from its header', js?.w === 8 && js?.h === 6);

// ---------- the report ----------
const variant = (name: string, pass: boolean, best: boolean, volume: number, issues: ReportVariant['issues'] = []): ReportVariant => ({
  name, pass, best, body: 'Shrink wrap body', size: '72.3 × 16.2 × 149.4 mm', inner: '69.3 × 13.2 × 146.4 mm',
  outerVolume: (volume / 1e6).toFixed(3) + ' L', innerVolume: (volume * 0.8 / 1e6).toFixed(3) + ' L', components: '10 parts · 0.061 L',
  packing: '52.0%', closestWall: '0.50 mm', checks: pass ? '55/55 pass' : `${issues.length} issue · 54/55 pass`,
  settings: 'Clearance 0.5 mm · wall 1.5 mm', volume, issues, image: {jpeg: JPEG, w: 8, h: 6}
});
const data = {
  project: 'Phone example — café', date: '26 Nov 2026', version: '1.5.0', view: 'Isometric view · Orthographic',
  settings: 'clearance 0.5 mm · wall 1.5 mm', unit: 'mm',
  variants: [variant('Baseline', true, true, 117e3), variant('Bigger battery', true, false, 124e3),
    variant('Slim', false, false, 110e3, [{text: 'Battery and Charging coil are 0.3 mm apart (need 0.5)', fail: true}])]
};
const bytes = buildReport(data, new Date(Date.UTC(2026, 10, 26, 12)));
const s = Buffer.from(bytes).toString('latin1');
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dps-report-')), 'report.pdf');
fs.writeFileSync(file, bytes);
check('a PDF: header, trailer and end', s.startsWith('%PDF-1.') && /trailer\s*<<[^]*\/Root 1 0 R/.test(s) && s.trimEnd().endsWith('%%EOF'));
const pages = (s.match(/\/Type \/Page\b/g) ?? []).length;
check(`a summary page and one per config: ${pages} pages`, pages === 4 && /\/Count 4\b/.test(s));
const xref = Number(s.match(/startxref\s+(\d+)/)![1]);
const offs = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map(m => Number(m[1]));
const size = Number(s.match(/\/Size (\d+)/)![1]);
check(`the cross-reference table points at every one of the ${offs.length} objects`, s.slice(xref, xref + 4) === 'xref' && offs.length === size - 1 && offs.every((o, i) => s.slice(o).startsWith(`${i + 1} 0 obj`)));
check('the standard Helvetica fonts, nothing embedded', /\/BaseFont \/Helvetica\b/.test(s) && /\/BaseFont \/Helvetica-Bold\b/.test(s) && /\/Encoding \/WinAnsiEncoding/.test(s) && !/FontFile/.test(s));
// Page contents: inflate each and read the text drawn.
const texts: string[] = [];
let drawn = 0;
for (const m of s.matchAll(/<< \/Length (\d+) \/Filter \/FlateDecode >>\s*stream\r?\n/g)) {
  const at = m.index! + m[0].length;
  const body = unzlibSync(bytes.subarray(at, at + Number(m[1])));
  const ops = Buffer.from(body).toString('latin1');
  drawn += (ops.match(/ Do Q/g) ?? []).length;
  texts.push([...ops.matchAll(/<([0-9a-f]+)> Tj/gi)].map(t => Buffer.from(t[1], 'hex').toString('latin1')).join(' | '));
}
check(`${texts.length} compressed content streams, one per page`, texts.length === 4);
// The three configs share one test picture here: on the summary and on each page, stored once.
const imgs = (s.match(/\/Subtype \/Image[^>]*\/Filter \/DCTDecode/g) ?? []).length;
check(`the picture is drawn ${drawn} times (summary and each page) and stored once, as JPEG`, imgs === 1 && drawn === 6, `(${imgs} stored)`);
const all = texts.join('\n');
check('the summary names the project (in WinAnsi: é and —) and the smallest passing config', texts[0].includes('Phone example \x97 caf\xe9') && texts[0].includes('Baseline') && /smallest/i.test(texts[0]));
check('the summary compares all three configs', ['Baseline', 'Bigger battery', 'Slim'].every(n => texts[0].includes(n)));
check('each config page has its figures', texts.slice(1).every((t, i) => t.includes(data.variants[i].name) && t.includes(data.variants[i].outerVolume) && t.includes('72.3 \xd7 16.2 \xd7 149.4 mm')));
check('the slim page lists its issue', texts[3].includes('Battery and Charging coil are 0.3 mm apart (need 0.5)'));
check('the report says config, never variant (v1.6)', texts[0].includes('Configs compared') && texts[0].includes('Config') && !/variant/i.test(all), all.match(/.{20}variant.{20}/i)?.[0] ?? '');
check('page numbers', /1 \/ 4|1 of 4|Page 1/.test(all) && /4 \/ 4|4 of 4|Page 4/.test(all));
console.log('   written to', file);

console.log(`${pass}/${pass + fail} checks passed`);
if (fail) process.exitCode = 1;
