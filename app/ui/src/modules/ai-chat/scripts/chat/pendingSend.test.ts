import assert from 'node:assert/strict';
import { pendingDelivered, type PendingSend } from './pendingSend.ts';
import type { Message } from './transcript.ts';

const user = (text: string): Message => ({ role: 'user', content: text });
const assistant = (text: string): Message => ({ role: 'assistant', content: text });
const pending: PendingSend = { id: 1, text: 'Hola Pi', phase: 'sending', userCount: 1 };

assert.equal(pendingDelivered(pending, [user('Hola Pi')]), false, 'an old identical message is not a new delivery');
assert.equal(pendingDelivered(pending, [user('Hola Pi'), assistant('Hola Pi')]), false, 'an assistant response cannot confirm a user send');
assert.equal(pendingDelivered(pending, [user('Hola Pi'), user('Otro mensaje')]), false, 'an unrelated message does not remove the preview');
assert.equal(pendingDelivered(pending, [user('Hola Pi'), user('Hola Pi')]), true, 'a newly arrived real user message replaces the preview');
assert.equal(pendingDelivered(pending, [user('Hola Pi'), user('Hola Pi\n\nContexto extra')]), true, 'server-side prompt context does not duplicate the preview');
assert.equal(pendingDelivered({ ...pending, phase: 'preparing' }, [user('Hola Pi'), user('Hola Pi')]), false, 'preparation is not confirmed delivery');
assert.equal(pendingDelivered({ ...pending, phase: 'transcribing', text: '' }, [user('Hola Pi'), user('Otra')]), false, 'transcription must not disappear before submission');
assert.equal(pendingDelivered({ ...pending, phase: 'failed' }, [user('Hola Pi'), user('Hola Pi')]), false, 'a failed send stays retryable');
assert.equal(pendingDelivered({ ...pending, text: '' }, [user('Hola Pi'), user('Attached image')]), true, 'an attachment-only message is confirmed by its arrival');
console.log('chat pending send reconciliation ok');
