import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import { deleteTemporary, getTemporaryAssetMetadata, readTemporary, uploadTemporary, verifyAssetExists } from '../src/media.js';

process.env.MEDIA_STORAGE_PROVIDER = 'local';
process.env.LOCAL_MEDIA_DIR = './.private-media-test';

afterEach(async () => { await fs.rm(new URL('../../.private-media-test', import.meta.url), { recursive: true, force: true }); });

describe('temporary local media adapter', () => {
  it('stores, verifies, reads, and idempotently deletes private screenshot bytes', async () => {
    const bytes = Buffer.from([1,2,3,4]);
    const asset = await uploadTemporary({ buffer: bytes, originalname: 'run.png' }, 'submission-test');
    expect(asset.provider).toBe('local');
    expect(await verifyAssetExists(asset.assetId)).toBe(true);
    expect((await getTemporaryAssetMetadata(asset.assetId)).size).toBe(bytes.length);
    expect(await readTemporary(asset.assetId)).toEqual(bytes);
    await deleteTemporary(asset.assetId);
    await deleteTemporary(asset.assetId);
    expect(await verifyAssetExists(asset.assetId)).toBe(false);
  });
  it('rejects path traversal references', async () => {
    await expect(readTemporary('..\\secret.txt')).rejects.toThrow('Invalid media reference');
  });
});
