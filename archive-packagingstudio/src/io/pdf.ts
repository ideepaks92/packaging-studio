// A small PDF writer for the study report: pages with text (the standard Helvetica fonts, so nothing
// is embedded), lines, rectangles, polygons and JPEG pictures. Positions are in points from the top
// left of the page (A4 by default). Page contents are compressed.
import {zlibSync} from 'fflate';

/** Helvetica and Helvetica-Bold advance widths (1/1000 em) for the characters 32–126. */
const W_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722,
  667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833,
  556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722,
  667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889,
  611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
/** Widths [regular, bold] of the other WinAnsi characters used. */
const W_EXTRA: Record<number, [number, number]> = {
  0x85: [1000, 1000], 0x91: [222, 278], 0x92: [222, 278], 0x93: [333, 500], 0x94: [333, 500], 0x95: [350, 350], 0x96: [556, 556],
  0x97: [1000, 1000], 0xa0: [278, 278], 0xb0: [400, 400], 0xb1: [584, 584], 0xb2: [333, 333], 0xb3: [333, 333], 0xb5: [556, 611],
  0xb7: [278, 278], 0xd7: [584, 584]
};
/** Characters outside Latin-1 that WinAnsi has. */
const WIN: Record<string, number> = {'…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97};
/** Characters it doesn't have, written another way. */
const SUBST: Record<string, string> = {'≥': '>=', '≤': '<=', '↔': '-', '→': '->', '←': '<-', '−': '-', '✓': '', '✕': 'x', ' ': ' ', ' ': ' '};

/** Text as WinAnsi codes (what the standard fonts print). */
export function winAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const sub = SUBST[ch];
    if (sub !== undefined) { for (const c of sub) out.push(c.charCodeAt(0)); continue; }
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c <= 126) out.push(c);
    else if (WIN[ch]) out.push(WIN[ch]);
    else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else if (c === 9 || c === 10) out.push(32);
    else out.push(63);
  }
  return out;
}

const codeWidth = (c: number, bold: boolean) =>
  c >= 32 && c <= 126 ? (bold ? W_BOLD : W_REG)[c - 32] : (W_EXTRA[c]?.[bold ? 1 : 0] ?? 556);

/** Width of text in points. */
export function textWidth(s: string, size: number, bold = false): number {
  let w = 0;
  for (const c of winAnsi(s)) w += codeWidth(c, bold);
  return (w * size) / 1000;
}

/** The text, cut with an ellipsis so it fits in `max` points. */
export function fitText(s: string, size: number, bold: boolean, max: number): string {
  if (textWidth(s, size, bold) <= max) return s;
  let t = s;
  while (t.length > 1 && textWidth(t + '…', size, bold) > max) t = t.slice(0, -1);
  return t.trimEnd() + '…';
}

/** Lines of at most `max` points, broken between words. */
export function wrapText(s: string, size: number, bold: boolean, max: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const next = cur ? cur + ' ' + word : word;
    if (!cur || textWidth(next, size, bold) <= max) { cur = next; continue; }
    lines.push(cur);
    cur = word;
  }
  if (cur) lines.push(cur);
  return lines.map(l => fitText(l, size, bold, max));
}

const num = (v: number) => (Math.round(v * 100) / 100).toString();
const hex2 = (b: number) => b.toString(16).padStart(2, '0');

function rgb(c: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
  const v = m ? parseInt(m[1], 16) : 0;
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map(x => num(x / 255)).join(' ');
}

export interface TextStyle {size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center'}
export interface ShapeStyle {fill?: string; stroke?: string; width?: number; radius?: number; dash?: number[]}

export class PdfPage {
  readonly ops: string[] = [];
  constructor(readonly width: number, readonly height: number) {}

  /** Text with its baseline at `y`. Returns its width. */
  text(x: number, y: number, s: string, o: TextStyle = {}): number {
    const size = o.size ?? 10;
    const bold = !!o.bold;
    const codes = winAnsi(s);
    let w = 0;
    for (const c of codes) w += codeWidth(c, bold);
    w = (w * size) / 1000;
    const x0 = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${rgb(o.color ?? '#111111')} rg ${num(x0)} ${num(this.height - y)} Td <${codes.map(hex2).join('')}> Tj ET`);
    return w;
  }

  private paint(o: ShapeStyle) {
    const f = !!o.fill, s = !!o.stroke;
    let pre = '';
    if (f) pre += `${rgb(o.fill!)} rg `;
    if (s) pre += `${rgb(o.stroke!)} RG ${num(o.width ?? 0.75)} w ${o.dash ? `[${o.dash.map(num).join(' ')}] 0 d ` : ''}`;
    return {pre, op: f && s ? 'B' : f ? 'f' : 'S'};
  }

  /** A rectangle (rounded with `radius`), top-left at x, y. */
  rect(x: number, y: number, w: number, h: number, o: ShapeStyle) {
    const {pre, op} = this.paint(o);
    const r = Math.min(o.radius ?? 0, w / 2, h / 2);
    const Y = this.height - y - h;
    if (r <= 0) { this.ops.push(`q ${pre}${num(x)} ${num(Y)} ${num(w)} ${num(h)} re ${op} Q`); return; }
    const k = 0.5523 * r;
    const [x1, y1, x2, y2] = [x, Y, x + w, Y + h];
    this.ops.push(`q ${pre}${num(x1 + r)} ${num(y1)} m ${num(x2 - r)} ${num(y1)} l ${num(x2 - r + k)} ${num(y1)} ${num(x2)} ${num(y1 + r - k)} ${num(x2)} ${num(y1 + r)} c `
      + `${num(x2)} ${num(y2 - r)} l ${num(x2)} ${num(y2 - r + k)} ${num(x2 - r + k)} ${num(y2)} ${num(x2 - r)} ${num(y2)} c `
      + `${num(x1 + r)} ${num(y2)} l ${num(x1 + r - k)} ${num(y2)} ${num(x1)} ${num(y2 - r + k)} ${num(x1)} ${num(y2 - r)} c `
      + `${num(x1)} ${num(y1 + r)} l ${num(x1)} ${num(y1 + r - k)} ${num(x1 + r - k)} ${num(y1)} ${num(x1 + r)} ${num(y1)} c h ${op} Q`);
  }

  line(x1: number, y1: number, x2: number, y2: number, color = '#d0d5dc', width = 0.75) {
    this.ops.push(`q ${rgb(color)} RG ${num(width)} w ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S Q`);
  }

  /** A filled polygon; points are [x, y] pairs from the top left. */
  polygon(pts: [number, number][], fill: string) {
    if (pts.length < 3) return;
    const path = pts.map(([x, y], i) => `${num(x)} ${num(this.height - y)} ${i ? 'l' : 'm'}`).join(' ');
    this.ops.push(`q ${rgb(fill)} rg ${path} h f Q`);
  }

  /** A picture added with Pdf.image, top-left at x, y. */
  image(name: string, x: number, y: number, w: number, h: number) {
    this.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.height - y - h)} cm /${name} Do Q`);
  }
}

interface Img {name: string; data: Uint8Array; w: number; h: number}

const enc = new TextEncoder();
const latin1 = (s: string) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
/** Text for the document information (any characters): UTF-16 with a byte order mark. */
const utf16 = (s: string) => '<FEFF' + [...s].map(ch => {
  const c = ch.codePointAt(0)!;
  if (c < 0x10000) return c.toString(16).padStart(4, '0');
  const v = c - 0x10000;
  return (0xd800 + (v >> 10)).toString(16) + (0xdc00 + (v & 0x3ff)).toString(16);
}).join('') + '>';

export class Pdf {
  readonly pages: PdfPage[] = [];
  private images: Img[] = [];
  constructor(readonly width = 595.28, readonly height = 841.89, readonly info: {title?: string; author?: string; subject?: string} = {}) {}

  page(): PdfPage {
    const p = new PdfPage(this.width, this.height);
    this.pages.push(p);
    return p;
  }

  /** A baseline JPEG (as a canvas writes it); returns the name to draw it with. */
  image(jpeg: Uint8Array, w: number, h: number): string {
    const name = 'Im' + (this.images.length + 1);
    this.images.push({name, data: jpeg, w, h});
    return name;
  }

  bytes(date = new Date()): Uint8Array {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const offsets: number[] = [];
    const put = (b: Uint8Array | string) => { const u = typeof b === 'string' ? latin1(b) : b; chunks.push(u); size += u.length; };
    const obj = (n: number, body: string | Uint8Array[], dict?: string) => {
      offsets[n] = size;
      if (typeof body === 'string') { put(`${n} 0 obj\n${body}\nendobj\n`); return; }
      put(`${n} 0 obj\n${dict}\nstream\n`);
      for (const b of body) put(b);
      put('\nendstream\nendobj\n');
    };
    put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    const firstImage = 6;
    const firstPage = firstImage + this.images.length;
    const pageIds = this.pages.map((_, i) => firstPage + i * 2);
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Kids [${pageIds.map(id => id + ' 0 R').join(' ')}] /Count ${this.pages.length} >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const d = date;
    const pad = (v: number) => String(v).padStart(2, '0');
    const stamp = `D:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    obj(5, `<< /Producer ${utf16('Design Packaging Studio')} /Creator ${utf16('Design Packaging Studio')} /CreationDate (${stamp})`
      + (this.info.title ? ` /Title ${utf16(this.info.title)}` : '') + (this.info.subject ? ` /Subject ${utf16(this.info.subject)}` : '')
      + (this.info.author ? ` /Author ${utf16(this.info.author)}` : '') + ' >>');
    this.images.forEach((im, i) => obj(firstImage + i, [im.data],
      `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>`));
    const xobjects = this.images.length ? ` /XObject << ${this.images.map((im, i) => `/${im.name} ${firstImage + i} 0 R`).join(' ')} >>` : '';
    this.pages.forEach((p, i) => {
      const id = pageIds[i];
      obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] /Contents ${id + 1} 0 R `
        + `/Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjects} >> >>`);
      const content = zlibSync(enc.encode(p.ops.join('\n')), {level: 6});
      obj(id + 1, [content], `<< /Length ${content.length} /Filter /FlateDecode >>`);
    });
    const count = firstPage + this.pages.length * 2;
    const xref = size;
    let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (let n = 1; n < count; n++) table += String(offsets[n]).padStart(10, '0') + ' 00000 n \n';
    put(table);
    put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }
}

/** Width and height of a JPEG, from its start-of-frame marker. */
export function jpegSize(b: Uint8Array): {w: number; h: number} | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return {h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8]};
    i += 2 + len;
  }
  return null;
}
