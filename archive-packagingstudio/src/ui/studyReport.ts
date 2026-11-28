// The study report (PDF): every variant pictured from the view on screen, its key figures and
// issues, and a summary page that compares them and names the smallest body that passes.
import {project, notify, prefs} from '../app/store';
import {settingsFor} from '../app/rules';
import {download, safeName} from '../io/export';
import {buildReport, type ReportData, type ReportVariant} from '../io/report';
import {allStats, smallestPassing} from './Compare';
import {captureEachVariant, jpegOf, viewText} from './snapshot';
import {len, unitName, vol} from './units';
import {vpRef} from './viewportRef';
import {fmt} from './components';

/** Pictures for the report: no caption strip (the page has its own), axes on, white. */
const REPORT_SHOT = {caption: false, axes: true, grid: false, bg: 'white' as const};

export async function buildStudyReport(signal?: AbortSignal): Promise<{bytes: Uint8Array; name: string}> {
  const vp = vpRef.current;
  const view = vp ? viewText(vp) : '';
  const shots = vp ? await captureEachVariant(REPORT_SHOT, signal, 1.5) : [];
  const rows = allStats();
  const best = smallestPassing(rows);
  const p = project.peek();
  const u = unitName();
  const size = (v: number[] | null) => (v ? v.map(x => len(x)).join(' × ') + ' ' + u : '—');
  const variants: ReportVariant[] = [];
  for (const [i, r] of rows.entries()) {
    const v = p.variants[i];
    const s = settingsFor(p, v);
    const shot = shots.find(x => x.variant.id === v.id);
    const comps = v.parts.filter(x => x.role === 'component').length;
    const ck = r.checks;
    variants.push({
      name: r.variant, pass: r.pass, best: r.variantId === best,
      body: r.body ?? 'No body', size: size(r.size), inner: size(r.inner),
      outerVolume: r.outerVolume === null ? '—' : vol(r.outerVolume), innerVolume: r.innerVolume === null ? '—' : vol(r.innerVolume),
      components: `${comps} part${comps === 1 ? '' : 's'} · ${vol(r.componentVolume)}`,
      packing: r.packing !== null ? (r.packing * 100).toFixed(1) + '%' : '—',
      closestWall: r.minClearance !== null ? `${len(r.minClearance)} ${u}` : '—',
      checks: ck ? (r.issues ? `${r.issues} issue${r.issues === 1 ? '' : 's'} · ${ck.passed}/${ck.count} pass` : `${ck.passed}/${ck.count} pass`) : '—',
      settings: `Clearance ${fmt(s.clearance)} mm · wall ${fmt(s.wall)} mm`,
      volume: r.outerVolume,
      issues: (ck?.issues ?? []).map(is => ({text: is.text, fail: is.severity === 'fail'})),
      image: shot ? await jpegOf(shot.canvas, 0.88) : undefined
    });
  }
  const base = settingsFor(p, p.variants[0]);
  const data: ReportData = {
    project: p.name,
    date: new Date().toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'}),
    version: __VERSION__,
    view,
    settings: `clearance ${fmt(base.clearance)} mm · wall ${fmt(base.wall)} mm`,
    unit: prefs.peek().units,
    variants
  };
  return {bytes: buildReport(data), name: safeName(p.name) + ' study report.pdf'};
}

/** Build the report and download it. */
export async function downloadStudyReport(signal?: AbortSignal) {
  const r = await buildStudyReport(signal);
  download(r.bytes, r.name, 'application/pdf');
  notify(`Downloaded ${r.name} (${project.peek().variants.length + 1} pages)`);
}
