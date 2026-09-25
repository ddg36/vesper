import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const showDebug = source.slice(source.indexOf('async function _vigiliaShowDebugIndicator'), source.indexOf('async function _vigiliaClearDebugIndicator'));
const showWatch = source.slice(source.indexOf('async function _vigiliaShowCdpWatchIndicator'), source.indexOf('async function _vigiliaRefreshThemeIndicators'));
assert.match(showDebug, /!target\.tabId && !target\.paneId && !target\.targetUrl/,
  'debug border must accept URL-routed CDP targets');
assert.match(showWatch, /!target\.tabId && !target\.paneId && !target\.targetUrl/,
  'capture border must accept URL-routed CDP targets');
assert.match(source, /_vigiliaShowCdpWatchIndicator\(owner/,
  'starting a watcher must request the capture border');
console.log('VIGILIA_INDICATOR_TARGET_ROUTING_OK');
