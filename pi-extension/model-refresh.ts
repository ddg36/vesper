// Refreshes provider model catalogs.
const REFRESH_TIMEOUT_MS = 15_000;

export async function nativeModelRefresh(runtime: any, refreshCatalogs: any, provider?: string) {
  const signal = AbortSignal.timeout(REFRESH_TIMEOUT_MS);
  try {
    const result = provider
      ? await runtime.refresh({ providers: [provider], signal })
      : await refreshCatalogs(runtime, signal);
    return {
      refreshed: !result.aborted && !result.errors?.size,
      timedOut: Boolean(result.aborted),
      failedProviders: [...(result.errors?.keys() || [])],
      provider: provider || null,
    };
  } catch {
    // Pi's existing snapshot stays available even if discovery fails.
    return { refreshed: false, timedOut: signal.aborted, failedProviders: provider ? [provider] : [], provider: provider || null, failed: true };
  }
}
