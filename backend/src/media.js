import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import ImageKit, { toFile } from '@imagekit/nodejs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../', process.env.LOCAL_MEDIA_DIR || '.private-media');
const provider = () => process.env.MEDIA_STORAGE_PROVIDER || 'local';
function imageKit() {
  if (!process.env.IMAGEKIT_PRIVATE_KEY || !process.env.IMAGEKIT_URL_ENDPOINT) throw new Error('ImageKit credentials are not configured');
  return new ImageKit({ privateKey: process.env.IMAGEKIT_PRIVATE_KEY });
}

export async function uploadTemporary(file, submissionId) {
  if (!['local','imagekit'].includes(provider())) throw new Error('MEDIA_STORAGE_PROVIDER must be local or imagekit');
  if (provider() === 'imagekit') {
    const client = imageKit();
    const result = await client.files.upload({ file: await toFile(file.buffer, file.originalname), fileName: `${submissionId}-${path.basename(file.originalname).replace(/[^a-zA-Z0-9.-]/g, '_')}`, folder: '/play-club/strava-evidence', isPrivateFile: true, useUniqueFileName: true });
    return { provider: 'imagekit', assetId: result.fileId };
  }
  const folder = path.join(root, submissionId);
  await fs.mkdir(folder, { recursive: true });
  const assetId = `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`;
  await fs.writeFile(path.join(folder, assetId), file.buffer, { flag: 'wx', mode: 0o600 });
  return { provider: 'local', assetId: `${submissionId}/${assetId}` };
}

export async function readTemporary(assetId) {
  if (provider() === 'imagekit') {
    const url = await getTemporaryDeliveryUrl(assetId);
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Temporary screenshot delivery failed (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }
  const resolved = path.resolve(root, assetId);
  if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error('Invalid media reference');
  return fs.readFile(resolved);
}

export async function getTemporaryDeliveryUrl(assetId, expiresIn = 90) {
  if (provider() !== 'imagekit') return null;
  const client = imageKit();
  const meta = await client.files.get(assetId);
  return client.helper.buildSrc({ src: meta.filePath, urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT, expiresIn, signed: true });
}

export async function getTemporaryAssetMetadata(assetId) {
  if (provider() === 'imagekit') {
    const { fileId, filePath, size, fileType, isPrivateFile, createdAt } = await imageKit().files.get(assetId);
    return { fileId, filePath, size, fileType, isPrivateFile, createdAt };
  }
  const resolved = path.resolve(root, assetId);
  if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error('Invalid media reference');
  const stat = await fs.stat(resolved);
  return { size: stat.size, createdAt: stat.birthtime.toISOString() };
}

export async function verifyAssetExists(assetId) {
  try { await getTemporaryAssetMetadata(assetId); return true; }
  catch (error) { if (error?.status === 404 || error?.code === 'ENOENT') return false; throw error; }
}

export async function deleteTemporary(assetId) {
  if (provider() === 'imagekit') {
    try { await imageKit().files.delete(assetId); }
    catch (error) { if (error?.status !== 404) throw error; }
    return;
  }
  const resolved = path.resolve(root, assetId);
  if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error('Invalid media reference');
  await fs.rm(resolved, { force: true });
}
