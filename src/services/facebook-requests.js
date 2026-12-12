// Local request contract, not a verified Meta API schema. No network transport.
export function buildFacebookRequest({ kind, caption, mediaSize, format }) {
  const operation = format === 'reel' && kind === 'video' ? 'reel' : kind;
  if (!['text','image','video','reel'].includes(operation)) throw Error('Unsupported operation');
  return { operation, kind, caption, mediaSize, mode: 'simulation' };
}
export async function executeMock(request, transport, timeoutMs = 5000) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw Error('Invalid timeout');
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => transport(request, { signal: controller.signal })),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(Error('Mock timeout')); }, timeoutMs); })
    ]);
  } finally { clearTimeout(timer); }
}
