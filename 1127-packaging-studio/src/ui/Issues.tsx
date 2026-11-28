// Issues list: every fit problem with its measured gap. Clicking one selects the parts, zooms to
// the spot and draws a leader line between the two closest points.
import * as THREE from 'three';
import {checks, pickedIssue} from '../app/checksState';
import {parts, selection} from '../app/store';
import type {Issue} from '../checks/live';
import {Icon} from './components';
import {vpRef} from './viewportRef';
import {len, unitName} from './units';

const KIND: Record<Issue['kind'], string> = {wall: 'Wall', outside: 'Outside', overlap: 'Overlap', gap: 'Gap', keepout: 'Keep-out'};

export function pickIssue(is: Issue | null) {
  pickedIssue.value = is?.id ?? null;
  if (!is) return;
  selection.value = [is.a, ...(is.b && is.kind !== 'wall' && is.kind !== 'outside' ? [is.b] : [])];
  const vp = vpRef.current;
  if (!vp) return;
  const box = new THREE.Box3().setFromPoints([new THREE.Vector3(...is.pa), new THREE.Vector3(...is.pb)]);
  const ids = [is.a, ...(is.b ? [is.b] : [])];
  const around = vp.bounds([is.a]);
  if (around) box.union(around);
  box.expandByScalar(Math.max(10, box.getSize(new THREE.Vector3()).length() * 0.15));
  vp.fit(box.isEmpty() ? vp.bounds(ids) : box, 380);
}

/** Rows shown at most (a long list is slow to draw and nobody reads past the worst ones). */
const ISSUE_ROWS = 200;

export function IssuesPanel() {
  const r = checks.value;
  const list = r.issues;
  const picked = pickedIssue.value;
  const names = new Map(parts.value.map(p => [p.id, p.name]));
  return (
    <section class="issues" aria-label="Issues" data-testid="issues">
      <div class="group-head issues-head">
        <span>Issues <span class={'count' + (list.length ? ' is-bad' : '')} data-testid="issue-count">{list.length}</span></span>
        <span class="issues-meta" title="Live check on the display meshes (about ±0.05 mm). The exact check runs before export.">
          {r.count ? `${r.passed}/${r.count} pass · live` : 'live'}</span>
      </div>
      {!list.length ? (
        <p class="empty-note ok-note"><Icon name="circle-check" size={14} /> No fit problems{r.minWall !== null ? ` · closest wall ${len(r.minWall)} ${unitName()}` : ''}.</p>
      ) : (
        <ul class="issue-list">
          {list.slice(0, ISSUE_ROWS).map(is => (
            <li key={is.id}>
              <button type="button" class={'issue is-' + is.severity + (picked === is.id ? ' is-picked' : '')} data-testid="issue" data-kind={is.kind}
                title={is.text + ' (click to show)'} onClick={() => pickIssue(picked === is.id ? null : is)}>
                <span class="issue-dot" aria-hidden="true" />
                <span class="issue-text">
                  <span class="issue-kind">{KIND[is.kind]}</span> {names.get(is.a) ?? ''}{is.b && is.kind !== 'wall' && is.kind !== 'outside' ? ' · ' + (names.get(is.b) ?? '') : ''}
                </span>
                <span class="issue-gap num">{is.kind === 'overlap' || is.kind === 'outside' || is.kind === 'keepout' ? '—' : `${len(is.gap)}/${len(is.need)}`}</span>
              </button>
            </li>
          ))}
          {list.length > ISSUE_ROWS && <li class="empty-note">and {list.length - ISSUE_ROWS} more (the worst are listed first)</li>}
        </ul>
      )}
    </section>
  );
}
