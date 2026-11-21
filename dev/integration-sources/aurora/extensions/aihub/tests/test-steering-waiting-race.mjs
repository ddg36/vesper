import assert from 'node:assert/strict';
import fs from 'node:fs';

const widget = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/steering-isolated.js', 'utf8');

assert.match(widget, /let steeringDeliveryPending = null;/,
  'steeringDeliveryPending debe estar declarado; si no, el ACK deja attach-btn visualmente pegado en waiting');

assert.match(widget,
  /else \{\s*\/\/ El escritor consumió el steering antes de que llegara el ACK de la UI\.[\s\S]*?waiting = false;[\s\S]*?steeringDeliveryPending = \{/,
  'steeringAttached-before-ACK debe liberar waiting');
assert.equal((widget.match(/else if \(steeringDeliveryPending\)/g) || []).length, 1,
  'steeringDeliveryPending no debe tener ramas duplicadas');

console.log('STEERING_WAITING_RACE_OK');
