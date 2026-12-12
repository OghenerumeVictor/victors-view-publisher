export async function jsonRequest(fetcher, url, options = {}, timeout = 15000) {
  const response = await fetcher(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(timeout)
  });
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { ok: response.ok, status: response.status, data, headers: response.headers };
}
