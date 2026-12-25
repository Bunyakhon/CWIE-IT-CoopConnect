// Use only for safe reads. A superseded or revoked view must not start another request.
const transientStatuses = new Set([408, 502, 503, 504]);

export async function readWithRecovery(read, isCurrent) {
  try {
    return await read();
  } catch (error) {
    if (error?.name === 'AbortError' || error?.code === 'ERR_CANCELED' ||
        error?.code === 'CANCELLED' || !isCurrent() ||
        !((!error?.status && (error instanceof TypeError || /^(ERR_NETWORK|ECONNABORTED|ETIMEDOUT)$/.test(error?.code || ''))) ||
        transientStatuses.has(error?.status))) throw error;
    return read();
  }
}
