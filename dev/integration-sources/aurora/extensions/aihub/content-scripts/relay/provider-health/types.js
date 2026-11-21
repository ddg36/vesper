(() => {
  'use strict';

  const CONTRACT_VERSION = 1;
  const MARKER_KEY = Symbol.for('__auroraProviderHealth:canonical:v1');

  function isLockedDataDescriptor(desc) {
    return !!desc && desc.writable === false && desc.configurable === false
      && Object.prototype.hasOwnProperty.call(desc, 'value');
  }

  function verifyCanonicalNamespace(ns) {
    if (!ns || typeof ns !== 'object') return false;
    const markerDesc = Object.getOwnPropertyDescriptor(ns, MARKER_KEY);
    if (!isLockedDataDescriptor(markerDesc) || markerDesc.value !== true) return false;
    const versionDesc = Object.getOwnPropertyDescriptor(ns, '__contractVersion');
    if (!isLockedDataDescriptor(versionDesc) || versionDesc.value !== CONTRACT_VERSION) return false;
    return true;
  }

  const globalDesc = Object.getOwnPropertyDescriptor(globalThis, '__auroraProviderHealth');
  let health;
  if (globalDesc === undefined) {
    health = {};
    Object.defineProperty(health, MARKER_KEY, { value: true, writable: false, configurable: false, enumerable: false });
    Object.defineProperty(health, '__contractVersion', { value: CONTRACT_VERSION, writable: false, configurable: false, enumerable: true });
    Object.defineProperty(globalThis, '__auroraProviderHealth', { value: health, writable: false, configurable: false, enumerable: true });
  } else {
    if (!isLockedDataDescriptor(globalDesc)) {
      throw new Error('__auroraProviderHealth: binding global preexistente no está bloqueado (writable/configurable) — namespace no confiable.');
    }
    health = globalDesc.value;
    if (!verifyCanonicalNamespace(health)) {
      throw new Error('__auroraProviderHealth: namespace preexistente no supera la verificación canónica (marca o versión de contrato ausente/incorrecta).');
    }
  }

  function defineLocked(key, value) {
    if (Object.prototype.hasOwnProperty.call(health, key)) return health[key];
    Object.defineProperty(health, key, { value, writable: false, configurable: false, enumerable: true });
    return value;
  }

  defineLocked('__defineLocked', defineLocked);
  defineLocked('__isLockedDataDescriptor', isLockedDataDescriptor);
  defineLocked('__verifyCanonicalNamespace', verifyCanonicalNamespace);
  defineLocked('__MARKER_KEY', MARKER_KEY);

  const AvailabilityState = Object.freeze({
    READY: 'READY',
    RATE_LIMITED: 'RATE_LIMITED',
    QUOTA_EXHAUSTED: 'QUOTA_EXHAUSTED',
    AUTH_REQUIRED: 'AUTH_REQUIRED',
    CHALLENGE_REQUIRED: 'CHALLENGE_REQUIRED',
    TEMP_UNAVAILABLE: 'TEMP_UNAVAILABLE',
    RESTRICTED: 'RESTRICTED',
    UNKNOWN: 'UNKNOWN',
  });

  const RequestActivityState = Object.freeze({
    IDLE: 'IDLE',
    QUEUED: 'QUEUED',
    SUBMITTED: 'SUBMITTED',
    WAITING_FIRST_OUTPUT: 'WAITING_FIRST_OUTPUT',
    PROGRESSING: 'PROGRESSING',
    STALLED: 'STALLED',
    INTERRUPTED: 'INTERRUPTED',
    COMPLETED: 'COMPLETED',
    FAILED: 'FAILED',
    CANCELLED: 'CANCELLED',
    UNKNOWN: 'UNKNOWN',
  });

  const ACTIVE_REQUEST_ACTIVITY_STATES = Object.freeze([
    RequestActivityState.QUEUED,
    RequestActivityState.SUBMITTED,
    RequestActivityState.WAITING_FIRST_OUTPUT,
    RequestActivityState.PROGRESSING,
    RequestActivityState.STALLED,
  ]);

  const JobState = Object.freeze({
    CREATED: 'CREATED',
    ACTIVE: 'ACTIVE',
    PAUSED: 'PAUSED',
    BLOCKED: 'BLOCKED',
    WAITING_TOOL: 'WAITING_TOOL',
    WAITING_RESULT: 'WAITING_RESULT',
    WAITING_FEEDBACK: 'WAITING_FEEDBACK',
    COMPLETED: 'COMPLETED',
    FAILED: 'FAILED',
    CANCELLED: 'CANCELLED',
    UNKNOWN: 'UNKNOWN',
  });

  const JOB_STATES_REQUIRING_ATTEMPT = Object.freeze([
    JobState.ACTIVE,
    JobState.PAUSED,
    JobState.BLOCKED,
    JobState.WAITING_TOOL,
    JobState.WAITING_RESULT,
    JobState.WAITING_FEEDBACK,
  ]);

  const ChannelState = Object.freeze({
    BOOTING: 'BOOTING',
    IDLE: 'IDLE',
    GENERATING: 'GENERATING',
    DISCARDED: 'DISCARDED',
    FROZEN: 'FROZEN',
    OFFLINE: 'OFFLINE',
    UNKNOWN: 'UNKNOWN',
  });

  const CHANNEL_ONLINE_PROPOSED_DERIVED = 'ONLINE';

  const Confidence = Object.freeze({
    HIGH: 'HIGH',
    MEDIUM: 'MEDIUM',
    LOW: 'LOW',
    UNKNOWN: 'UNKNOWN',
  });

  const EventName = Object.freeze({
    AVAILABILITY_CHANGED: 'provider.availability.changed',
    REQUEST_ACTIVITY_CHANGED: 'provider.request.activity.changed',
    JOB_STATE_CHANGED: 'cloud.job.state.changed',
    HEALTH_SNAPSHOT: 'provider.health.snapshot',
  });

  const AVAILABILITY_SOURCE = 'adapter';

  defineLocked('CONTRACT_VERSION', CONTRACT_VERSION);
  defineLocked('AvailabilityState', AvailabilityState);
  defineLocked('RequestActivityState', RequestActivityState);
  defineLocked('ACTIVE_REQUEST_ACTIVITY_STATES', ACTIVE_REQUEST_ACTIVITY_STATES);
  defineLocked('JobState', JobState);
  defineLocked('JOB_STATES_REQUIRING_ATTEMPT', JOB_STATES_REQUIRING_ATTEMPT);
  defineLocked('ChannelState', ChannelState);
  defineLocked('CHANNEL_ONLINE_PROPOSED_DERIVED', CHANNEL_ONLINE_PROPOSED_DERIVED);
  defineLocked('Confidence', Confidence);
  defineLocked('EventName', EventName);
  defineLocked('AVAILABILITY_SOURCE', AVAILABILITY_SOURCE);
})();
