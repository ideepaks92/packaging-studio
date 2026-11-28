// The study report (PDF): a summary page with the result, a comparison of every variant and their
// outer volumes, then one page per variant with its picture (the view on screen), key figures and
// issues. Figures arrive already formatted (in the units the user shows), so this file only lays out.
import {Pdf, fitText, textWidth, wrapText, type PdfPage} from './pdf';
import {LOGO_PATHS} from '../ui/logoMark';

export interface ReportImage {jpeg: Uint8Array; w: number; h: number}

export interface ReportVariant {
  name: string;
  pass: boolean;
  /** The smallest variant that passes every check. */
  best: boolean;
  body: string;
  size: string;
  inner: string;
  outerVolume: string;
  innerVolume: string;
  components: string;
  packing: string;
  closestWall: string;
  checks: string;
  settings: string;
  /** Outer volume (any unit) for the bars, or null. */
  volume: number | null;
  issues: {text: string; fail: boolean}[];
  image?: ReportImage;
}

export interface ReportData {
  project: string;
  /** "26 Nov 2026" */
  date: string;
  version: string;
  /** "Isometric view · Orthographic" */
  view: string;
  /** "Clearance 0.5 mm · wall 1.5 mm" */
  settings: string;
  /** "mm" or "in" */
  unit: string;
  variants: ReportVariant[];
}

const INK = '#16191d';
const MUTED = '#5f6873';
const FAINT = '#8a939e';
const LINE = '#dde1e6';
const ACCENT = '#2563eb';
const GOOD = '#15803d';
const GOOD_BG = '#eaf6ee';
const BAD = '#c2262d';
const BAD_BG = '#fdeced';
const WARN = '#b45309';
const M = 44;

function logo(p: PdfPage, x: number, y: number, size: number) {
  const k = size / 32;
  for (const [d, fill] of LOGO_PATHS) {
    const v = d.replace(/[MZ]/g, ' ').trim().split(/\s+/).map(Number);
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < v.length; i += 2) pts.push([x + v[i] * k, y + v[i + 1] * k]);
    p.polygon(pts, fill);
  }
}

function header(p: PdfPage, right: string) {
  logo(p, M, 30, 18);
  p.text(M + 24, 43, 'Design Packaging Studio', {size: 9.5, bold: true});
  p.text(p.width - M, 43, fitText(right, 8.5, false, 300), {size: 8.5, color: MUTED, align: 'right'});
  p.line(M, 56, p.width - M, 56, LINE);
}

function footer(p: PdfPage, d: ReportData, n: number, total: number) {
  const y = p.height - 30;
  p.line(M, y - 12, p.width - M, y - 12, LINE);
  p.text(M, y, fitText(`${d.project} · study report · Design Packaging Studio v${d.version} · figures from the live checks`, 7.5, false, 420), {size: 7.5, color: FAINT});
  p.text(p.width - M, y, `${n} / ${total}`, {size: 7.5, color: FAINT, align: 'right'});
}

/** A rounded label; returns its width. */
function pill(p: PdfPage, x: number, y: number, text: string, color: string, bg: string, align: 'left' | 'right' = 'left') {
  const size = 8;
  const t = fitText(text, size, true, 200);
  const w = textWidth(t, size, true) + 14;
  const x0 = align === 'right' ? x - w : x;
  p.rect(x0, y - 11, w, 16, {fill: bg, radius: 8});
  p.text(x0 + 7, y, t, {size, bold: true, color});
  return w;
}

/** Pictures already in each file, so one shown on two pages is stored once. */
const embedded = new WeakMap<Pdf, Map<Uint8Array, string>>();

function picture(p: PdfPage, pdf: Pdf, im: ReportImage, x: number, y: number, maxW: number, maxH: number) {
  const k = Math.min(maxW / im.w, maxH / im.h);
  const w = im.w * k, h = im.h * k;
  const x0 = x + (maxW - w) / 2;
  let seen = embedded.get(pdf);
  if (!seen) embedded.set(pdf, seen = new Map());
  let name = seen.get(im.jpeg);
  if (!name) seen.set(im.jpeg, name = pdf.image(im.jpeg, im.w, im.h));
  p.image(name, x0, y, w, h);
  p.rect(x0, y, w, h, {stroke: LINE, width: 0.6});
  return {w, h, x: x0};
}

function summary(pdf: Pdf, d: ReportData) {
  const p = pdf.page();
  const W = p.width - 2 * M;
  header(p, `Study report · ${d.date}`);
  let y = 104;
  p.text(M, y, fitText(d.project, 26, true, W), {size: 26, bold: true, color: INK});
  y += 22;
  const n = d.variants.length;
  p.text(M, y, fitText(`${n} config${n === 1 ? '' : 's'} · ${d.settings} · pictures: ${d.view}`, 10.5, false, W), {size: 10.5, color: MUTED});

  // The result.
  y += 22;
  const best = d.variants.find(v => v.best);
  const passing = d.variants.filter(v => v.pass).length;
  p.rect(M, y, W, 74, {fill: best ? GOOD_BG : '#fdf4e7', radius: 10});
  p.text(M + 16, y + 22, best ? 'Smallest body that passes every check' : 'No config passes every check yet', {size: 9, bold: true, color: best ? GOOD : WARN});
  if (best) {
    p.text(M + 16, y + 44, fitText(best.name, 17, true, W - 32), {size: 17, bold: true, color: INK});
    p.text(M + 16, y + 62, fitText(`${best.body} · ${best.size} · ${best.outerVolume} outer · ${best.packing} packed`, 9.5, false, W - 32), {size: 9.5, color: MUTED});
  } else {
    const fewest = d.variants.slice().sort((a, b) => a.issues.length - b.issues.length)[0];
    p.text(M + 16, y + 44, fitText(fewest ? `Closest: ${fewest.name} (${fewest.checks})` : 'Add components and a body to compare', 14, true, W - 32), {size: 14, bold: true, color: INK});
    p.text(M + 16, y + 62, 'Fix the issues listed on each config’s page, then export again.', {size: 9.5, color: MUTED});
  }
  p.text(M + W - 16, y + 22, `${passing} of ${n} pass`, {size: 9, bold: true, color: best ? GOOD : WARN, align: 'right'});

  // Comparison table.
  y += 104;
  p.text(M, y, 'Configs compared', {size: 12, bold: true});
  y += 12;
  const cols: [string, number, 'left' | 'right'][] = [
    ['Config', 90, 'left'], ['Body', 84, 'left'], [`Outer size (${d.unit})`, 114, 'left'], ['Outer volume', 58, 'right'],
    ['Packing', 44, 'right'], ['Closest wall', 52, 'right'], ['Checks', W - 450, 'right'] // ends at the right edge (cells start 8 in)
  ];
  const rowH = 22;
  p.rect(M, y, W, rowH, {fill: '#f3f5f7', radius: 4});
  let x = M + 8;
  for (const [label, w, align] of cols) {
    p.text(align === 'right' ? x + w - 8 : x, y + 14.5, label, {size: 7.5, bold: true, color: MUTED, align});
    x += w;
  }
  y += rowH;
  const rows = d.variants.slice(0, 18);
  for (const v of rows) {
    if (v.best) p.rect(M, y, W, rowH, {fill: '#eef4ff', radius: 4});
    const cells = [v.name, v.body, v.size, v.outerVolume, v.packing, v.closestWall, v.pass ? 'all pass' : `${v.issues.length} issue${v.issues.length === 1 ? '' : 's'}`];
    x = M + 8;
    cols.forEach(([, w, align], i) => {
      const bold = i === 0;
      const color = i === 6 ? (v.pass ? GOOD : BAD) : i === 0 ? INK : '#2b3138';
      const t = fitText(cells[i], 8.5, bold || i === 6, w - 10);
      p.text(align === 'right' ? x + w - 8 : x, y + 14.5, t, {size: 8.5, bold: bold || i === 6, color, align});
      x += w;
    });
    p.line(M, y + rowH, M + W, y + rowH, LINE, 0.5);
    y += rowH;
  }
  if (d.variants.length > rows.length) { p.text(M + 8, y + 14, `… and ${d.variants.length - rows.length} more configs (one page each)`, {size: 8.5, color: MUTED}); y += rowH; }
  if (rows.some(v => v.best)) p.text(M, y + 14, 'Highlighted: the smallest body that passes every check.', {size: 7.5, color: FAINT});

  // Outer volume bars.
  const vols = d.variants.filter(v => v.volume !== null).slice(0, 10);
  if (vols.length > 1) {
    y += 40;
    p.text(M, y, 'Outer volume', {size: 12, bold: true});
    y += 14;
    const max = Math.max(...vols.map(v => v.volume!));
    const first = vols[0].volume!;
    const barX = M + 120, barW = W - 120 - 120;
    for (const v of vols) {
      p.text(M, y + 10, fitText(v.name, 8.5, false, 112), {size: 8.5, color: INK});
      p.rect(barX, y + 1, barW, 12, {fill: '#f1f3f5', radius: 3});
      p.rect(barX, y + 1, Math.max(3, (barW * v.volume!) / max), 12, {fill: v.best ? ACCENT : v.pass ? '#93b4f3' : '#efa3a6', radius: 3});
      const delta = v === vols[0] ? '' : ` (${v.volume! >= first ? '+' : '−'}${Math.abs((v.volume! / first - 1) * 100).toFixed(1)}%)`;
      p.text(M + W, y + 10, v.outerVolume + delta, {size: 8.5, color: MUTED, align: 'right'});
      y += 19;
    }
    p.text(M, y + 8, `Change against ${vols[0].name}. Red: has issues.`, {size: 7.5, color: FAINT});
  }

  // Thumbnails, while they fit.
  const pics = d.variants.filter(v => v.image);
  const per = 3, gap = 12, tw = (W - gap * (per - 1)) / per;
  if (pics.length) {
    y += 34;
    const th = tw * 0.62;
    if (y + th + 40 < p.height - 60) {
      p.text(M, y, 'At a glance', {size: 12, bold: true});
      y += 12;
      for (let i = 0; i < pics.length; i++) {
        const col = i % per;
        if (i && col === 0) { y += th + 28; if (y + th + 20 > p.height - 60) break; }
        const v = pics[i];
        const bx = M + col * (tw + gap);
        p.rect(bx, y, tw, th, {fill: '#ffffff', stroke: v.best ? ACCENT : LINE, width: v.best ? 1.2 : 0.6, radius: 6});
        picture(p, pdf, v.image!, bx + 4, y + 4, tw - 8, th - 8);
        p.text(bx, y + th + 13, fitText(v.name, 8.5, true, tw - 60), {size: 8.5, bold: true});
        p.text(bx + tw, y + th + 13, v.pass ? 'passes' : v.checks, {size: 8, color: v.pass ? GOOD : BAD, align: 'right'});
      }
    }
  }
  return p;
}

function variantPage(pdf: Pdf, d: ReportData, v: ReportVariant) {
  const p = pdf.page();
  const W = p.width - 2 * M;
  header(p, `${d.project} · ${d.date}`);
  let y = 98;
  p.text(M, y, fitText(v.name, 20, true, W - 190), {size: 20, bold: true, color: INK});
  let right = p.width - M;
  right -= pill(p, right, y - 3, v.pass ? 'Passes every check' : v.checks, v.pass ? GOOD : BAD, v.pass ? GOOD_BG : BAD_BG, 'right') + 6;
  if (v.best) pill(p, right, y - 3, 'Smallest passing', ACCENT, '#e8efff', 'right');
  y += 18;
  p.text(M, y, fitText(`${v.body} · ${v.settings}`, 9.5, false, W), {size: 9.5, color: MUTED});
  y += 14;
  if (v.image) {
    const r = picture(p, pdf, v.image, M, y, W, 380);
    y += r.h + 13;
    p.text(M, y, fitText(d.view, 8, false, W), {size: 8, color: FAINT});
    y += 20;
  } else {
    y += 10;
  }

  // Key figures in two columns.
  p.text(M, y, 'Key figures', {size: 12, bold: true});
  y += 8;
  const figs: [string, string][] = [
    ['Outer size', v.size], ['Inner size', v.inner], ['Outer volume', v.outerVolume], ['Inner volume', v.innerVolume],
    ['Components', v.components], ['Packing ratio', v.packing], ['Closest wall', v.closestWall], ['Checks', v.checks]
  ];
  const colW = (W - 24) / 2;
  figs.forEach(([k, val], i) => {
    const cx = M + (i % 2) * (colW + 24);
    const cy = y + Math.floor(i / 2) * 22;
    p.line(cx, cy + 22, cx + colW, cy + 22, LINE, 0.5);
    p.text(cx, cy + 15, k, {size: 9, color: MUTED});
    const color = k === 'Checks' ? (v.pass ? GOOD : BAD) : INK;
    p.text(cx + colW, cy + 15, fitText(val, 9.5, true, colW - 90), {size: 9.5, bold: true, color, align: 'right'});
  });
  y += Math.ceil(figs.length / 2) * 22 + 28;

  // Issues.
  p.text(M, y, v.issues.length ? `Issues (${v.issues.length})` : 'Issues', {size: 12, bold: true});
  y += 18;
  if (!v.issues.length) {
    p.text(M, y, 'None: every clearance, wall, overlap and keep-out check passes.', {size: 9.5, color: GOOD});
    return p;
  }
  const bottom = p.height - 64;
  let shown = 0;
  for (const is of v.issues) {
    const lines = wrapText(is.text, 9.5, false, W - 16);
    if (y + lines.length * 13 > bottom - 14) break;
    p.rect(M, y - 7, 6, 6, {fill: is.fail ? BAD : WARN, radius: 3});
    for (const l of lines) { p.text(M + 14, y, l, {size: 9.5, color: INK}); y += 13; }
    y += 4;
    shown++;
  }
  if (shown < v.issues.length) p.text(M + 14, y, `… and ${v.issues.length - shown} more (see the Issues panel in the studio)`, {size: 9, color: MUTED});
  return p;
}

export function buildReport(d: ReportData, date = new Date()): Uint8Array {
  const pdf = new Pdf(595.28, 841.89, {title: `${d.project} · study report`, subject: 'Design Packaging Studio study report'});
  summary(pdf, d);
  for (const v of d.variants) variantPage(pdf, d, v);
  pdf.pages.forEach((p, i) => footer(p, d, i + 1, pdf.pages.length));
  return pdf.bytes(date);
}
