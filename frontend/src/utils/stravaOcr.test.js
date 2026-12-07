import { describe, expect, it, vi } from 'vitest';
import { extractStravaValues, parseStravaText, validateScreenshot } from './stravaOcr';

const file = (type = 'image/png', size = 100) => ({ type, size });

describe('browser Strava OCR helpers', () => {
  it('extracts distance, time, pace, and date from common activity text', () => {
    expect(parseStravaText('Distance 5.02 km\nMoving Time 31:02\nAvg Pace 6:11 /km\nJun 4, 2026')).toEqual({ distanceKm: 5.02, durationSeconds: 1862, averagePaceSecondsKm: 371, activityDate: '2026-06-04' });
  });
  it('keeps a labelled pace separate from a human-readable Strava duration', () => {
    expect(parseStravaText('Distance\n3.12 km\nPace\n9:57/km\nTime\n31m 5s\nSTRAVA')).toEqual({ distanceKm: 3.12, durationSeconds: 1865, averagePaceSecondsKm: 597, activityDate: null });
  });
  it('keeps unrecognized fields empty so the member can enter them', () => {
    expect(parseStravaText('Morning activity')).toEqual({ distanceKm: null, durationSeconds: null, averagePaceSecondsKm: null, activityDate: null });
  });
  it('rejects unsupported, missing, and oversized files', () => {
    expect(validateScreenshot(null)).toMatch(/Choose a screenshot/);
    expect(validateScreenshot(file('image/gif'))).toMatch(/JPG, PNG, or WebP/);
    expect(validateScreenshot(file('image/png', 11 * 1024 * 1024))).toMatch(/10 MB/);
    expect(validateScreenshot(file())).toBeNull();
  });
  it('runs OCR in the worker abstraction and reports progress', async () => {
    const onProgress = vi.fn(); const worker = { recognize: vi.fn().mockResolvedValue({ data: { text: '4 km' } }), terminate: vi.fn() };
    const result = await extractStravaValues(file(), { workerFactory: vi.fn().mockResolvedValue(worker), onProgress });
    expect(result.values.distanceKm).toBe(4); expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it('surfaces OCR failure and still terminates the worker', async () => {
    const worker = { recognize: vi.fn().mockRejectedValue(new Error('bad image')), terminate: vi.fn() };
    await expect(extractStravaValues(file(), { workerFactory: vi.fn().mockResolvedValue(worker) })).rejects.toThrow('bad image');
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
