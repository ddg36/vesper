(() => {
  'use strict';
  const relayV2 = globalThis.__vesperRelayV2;
  document.documentElement.dataset.vesperCloudRelayHost = location.hostname.toLowerCase();

  try {
    if (!relayV2?.findProvider || !relayV2?.createRelay) throw new Error('relay_v2_missing');
    const driver = relayV2.findProvider(location);
    if (!driver) throw new Error('provider_driver_missing');
    const existing = globalThis.__vesperRelayInstance;
    if (existing?.driverId === driver.id) {
      document.documentElement.dataset.vesperCloudRelayBootstrap = 'ready';
      return;
    }
    const instance = relayV2.createRelay(driver);
    globalThis.__vesperRelayInstance = instance;
    instance.start();
    document.documentElement.dataset.vesperCloudRelayBootstrap = 'ready';
    document.documentElement.dataset.vesperCloudRelayBootstrapDetail = `${driver.id}@${driver.version}`;
  } catch (error) {
    document.documentElement.dataset.vesperCloudRelayBootstrap = 'error';
    document.documentElement.dataset.vesperCloudRelayBootstrapDetail = error?.message || String(error);
  }
})();
