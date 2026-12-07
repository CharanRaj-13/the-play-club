export const MAX_SCREENSHOT_BYTES = 10 * 1024 * 1024;
export const SUPPORTED_SCREENSHOT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function validateScreenshot(file) {
  if (!file) return 'Choose a screenshot to continue.';
  if (!SUPPORTED_SCREENSHOT_TYPES.includes(file.type)) return 'Choose a JPG, PNG, or WebP image.';
  if (file.size > MAX_SCREENSHOT_BYTES) return 'Choose an image smaller than 10 MB.';
  return null;
}

function parseDurationValue(value) {
  if (!value) return null;
  const text = value.trim();
  const units = text.match(/^\s*(?:(\d+)\s*(?:h|hr|hrs|hours?)\s*)?(?:(\d+)\s*(?:m|min|mins|minutes?)\s*)?(?:(\d+)\s*(?:s|sec|secs|seconds?)\s*)?$/i);
  if (units && units.slice(1).some(part => part !== undefined)) {
    const hours = Number(units[1] || 0);
    const minutes = Number(units[2] || 0);
    const seconds = Number(units[3] || 0);
    return hours * 3600 + minutes * 60 + seconds;
  }
  const clock = text.match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
  if (!clock) return null;
  return clock[3] === undefined
    ? Number(clock[1]) * 60 + Number(clock[2])
    : Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
}

export function parseStravaText(text) {
  const distanceMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:km|kilomet(?:er|re)s?)\b/i);
  const distanceKm = distanceMatch ? Number(distanceMatch[1].replace(',', '.')) : null;
  const paceMatch = text.match(/\b(\d{1,2}):(\d{2})\s*(?:\/|per\s*)\s*km\b/i);
  const averagePaceSecondsKm = paceMatch ? Number(paceMatch[1]) * 60 + Number(paceMatch[2]) : null;
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const durationLabel = /^(?:moving\s*time|elapsed\s*time|duration|time)\b\s*:?[\s-]*(.*)$/i;
  let durationSeconds = null;
  for (let i = 0; i < lines.length && durationSeconds === null; i++) {
    const label = lines[i].match(durationLabel);
    if (!label) continue;
    // OCR often places the label and value on adjacent lines. Never let this
    // lookup skip over a Pace label and mistake its mm:ss value for duration.
    let candidate = label[1];
    if (!candidate) {
      const next = lines[i + 1] || '';
      if (/^(?:pace|avg\.?\s*pace|average\s*pace|distance|time|moving\s*time|elapsed\s*time)\b/i.test(next)) continue;
      candidate = next;
    }
    durationSeconds = parseDurationValue(candidate);
  }
  if (durationSeconds === null) {
    const units = text.match(/\b(\d+)\s*(?:h|hr|hrs|hours?)\s*(?:(\d+)\s*(?:m|min|mins|minutes?))?\s*(?:(\d+)\s*(?:s|sec|secs|seconds?))?\b|\b(\d+)\s*(?:m|min|mins|minutes?)\s*(\d+)\s*(?:s|sec|secs|seconds?)\b/i);
    if (units) {
      if (units[1] !== undefined) durationSeconds = Number(units[1]) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0);
      else durationSeconds = Number(units[4]) * 60 + Number(units[5]);
    }
  }
  if (durationSeconds === null) {
    const hms = text.match(/\b(\d{1,2}):(\d{2}):(\d{2})\b/);
    if (hms) durationSeconds = Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
    else {
      const clocks = [...text.matchAll(/\b(\d{1,3}):(\d{2})\b/g)];
      const durationClock = clocks.find(match => {
        const trailing = text.slice(match.index + match[0].length, match.index + match[0].length + 12);
        return !(paceMatch && match[0] === paceMatch[0]) && !/^\s*\/\s*km\b/i.test(trailing);
      });
      if (durationClock) durationSeconds = Number(durationClock[1]) * 60 + Number(durationClock[2]);
    }
  }
  let activityDate = null;
  const dateMatch = text.match(/\b(?:\d{1,2}\s+[A-Za-z]{3,}\s+\d{4}|[A-Za-z]{3,}\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})\b/);
  if (dateMatch) {
    const raw = dateMatch[0];
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) activityDate = `${iso[1]}-${iso[2]}-${iso[3]}`;
    else {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) activityDate = `${parsed.getFullYear()}-${String(parsed.getMonth()+1).padStart(2,'0')}-${String(parsed.getDate()).padStart(2,'0')}`;
    }
  }
  return { distanceKm: distanceKm && distanceKm > 0 ? distanceKm : null, durationSeconds: durationSeconds && durationSeconds > 0 ? durationSeconds : null, averagePaceSecondsKm: averagePaceSecondsKm && averagePaceSecondsKm > 0 ? averagePaceSecondsKm : null, activityDate };
}

export async function extractStravaValues(file, { onProgress = () => {}, onWorker = () => {}, timeoutMs = 45_000, workerFactory } = {}) {
  const invalid = validateScreenshot(file);
  if (invalid) throw new Error(invalid);
  const factory = workerFactory || (async (...args) => (await import('tesseract.js')).createWorker(...args));
  const worker = await factory('eng', 1, { logger: message => { if (message.status === 'recognizing text') onProgress(Math.round(message.progress * 100)); } });
  onWorker(worker);
  let timeout;
  try {
    const result = await Promise.race([worker.recognize(file), new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('OCR timed out. Enter the run values manually or try again.')), timeoutMs); })]);
    return { values: parseStravaText(result.data.text), text: result.data.text };
  } finally { clearTimeout(timeout); await worker.terminate(); }
}
