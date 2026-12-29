import { describe, expect, it } from 'vitest';
import { planCloudSync, remoteToPersisted, type LocalCanvasForSync } from './sync';
import type { RemoteCanvas } from './api';

const emptyRecord = {
  version: 1 as const,
  lastActive: 1_000,
  viewport: { x: 0, y: 0, zoom: 1 },
  blocks: {},
  blockOrder: [] as string[],
  connections: [],
  selectedBlockIds: [] as string[],
  selectedConnectionId: null,
};

function local(id: string, lastActive: number): LocalCanvasForSync {
  return { id, title: id, lastActive, record: { ...emptyRecord, lastActive } };
}

function remote(id: string, updatedAtMs: number): RemoteCanvas {
  return { id, title: id, data: { ...emptyRecord, lastActive: updatedAtMs }, updatedAt: new Date(updatedAtMs).toISOString() };
}

describe('planCloudSync', () => {
  it('uploads local-only canvases and downloads remote-only canvases', () => {
    const plan = planCloudSync([local('a', 100)], [remote('b', 200)]);
    expect(plan).toEqual([
      { type: 'upload', local: expect.objectContaining({ id: 'a' }) },
      { type: 'download', remote: expect.objectContaining({ id: 'b' }) },
    ]);
  });

  it('lets the newer side win and skips unchanged', () => {
    const plan = planCloudSync(
      [local('a', 300), local('b', 100), local('c', 200)],
      [remote('a', 100), remote('b', 400), remote('c', 200)],
    );
    expect(plan.map((a) => [a.type, 'id' in a ? a.id : ('local' in a ? a.local.id : a.remote.id)])).toEqual([
      ['upload', 'a'],
      ['download', 'b'],
      ['skip', 'c'],
    ]);
  });
});

describe('remoteToPersisted', () => {
  it('hydrates a remote payload into a local record', () => {
    const rec = remoteToPersisted(remote('x', 5_000), 1_000);
    expect(rec.lastActive).toBeGreaterThanOrEqual(5_000);
    expect(rec.version).toBe(1);
  });
});
