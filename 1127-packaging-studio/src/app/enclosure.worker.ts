// Web worker: builds generated bodies off the main thread so dragging stays smooth.
import {generateEnclosure, provideMeshes, type EnclosureJob, type MeshArrays} from './enclosure';

const ctx = self as unknown as {onmessage: (e: MessageEvent) => void; postMessage: (m: unknown, t?: Transferable[]) => void};
ctx.onmessage = e => {
  const job = e.data as EnclosureJob & {id: number; meshes?: Record<string, MeshArrays>};
  if (job.meshes) provideMeshes(job.meshes);
  let enc = null, error = '';
  try {
    enc = generateEnclosure(job.style, job.comps, job.settings, job.params, job.quality, job.startAt);
  } catch (err) {
    error = String(err);
  }
  const transfer = enc ? [enc.positions.buffer, enc.normals.buffer, enc.indices.buffer, enc.net.poles.buffer] : [];
  ctx.postMessage({id: job.id, enc, error}, transfer as Transferable[]);
};
