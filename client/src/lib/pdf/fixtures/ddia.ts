import file from './ddia.canvasgpt.json';
import type { Block, Connection } from '@/types';

/** A canvas mirroring Gabby's "Designing Data-Intensive Applications" notes (12 blocks, 21 links). */
export function ddia() {
  const blocks = JSON.parse(JSON.stringify(file.canvas.blocks)) as Record<string, Block>;
  const connections = JSON.parse(JSON.stringify(file.canvas.connections)) as Connection[];
  return { blocks, connections, ids: file.canvas.blockOrder as string[], rootId: file.agent.book.rootId, name: file.name };
}

/** Expected reading order of the chapter's notes. */
export const DDIA_ORDER = [
  'n_reliable', 'n_expect', 'n_faults', 'n_dataparts', 'n_jobs', 'n_important', 'n_scal', 'n_load',
];
