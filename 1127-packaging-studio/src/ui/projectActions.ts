// Project file actions shared by the menus, shortcuts and the start screen.
import {signal} from '@preact/signals';
import {hidden, loadProject, notify, project} from '../app/store';
import {addRecent, buildDps, listRecent, openRecent, pickFile, pickFiles, type RecentEntry} from '../io/dps';
import {download, safeName} from '../io/export';
import {importFiles, openDpsFile} from '../io/importer';

export const recent = signal<RecentEntry[]>(listRecent());

export async function saveProject() {
  const p = project.value;
  const {data, missing} = await buildDps(p, {hidden: hidden.value});
  const name = safeName(p.name) + '.dps';
  download(data, name, 'application/zip');
  await addRecent(p, data, name);
  recent.value = listRecent();
  notify(missing.length
    ? `Saved ${name} · ${missing.length} imported mesh${missing.length > 1 ? 'es were' : ' was'} not stored in this browser and will download again`
    : `Saved ${name} (${(data.byteLength / 1024).toFixed(0)} KB)`);
}

export async function openProject() {
  const f = await pickFile('.dps');
  if (!f) return;
  await openDpsFile(f);
  recent.value = listRecent();
}

export async function importModel() {
  const files = await pickFiles('.step,.stp,.stl,.dps');
  if (files.length) await importFiles(files);
}

export async function openRecentProject(key: string) {
  try {
    const {project: p, view} = await openRecent(key);
    loadProject(p, view);
    notify(`Opened ${p.name}`);
  } catch (e) {
    notify(String((e as Error)?.message ?? e));
  }
}
