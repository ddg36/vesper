import assert from 'node:assert/strict';
import {
  createReference, appendVersion, currentVersion, restoreVersion, sameVisual,
  visualMessage, visualStatus, visibleVersion, hasAnnotations, visualPending, applyVisualSent,
} from './visualReferences.ts';
const image = (data: string) => ({ type: 'image' as const, mimeType: 'image/png', data });
const source = { image: image('original'), size: { w: 640, h: 480 } };
let ref = createReference('Character reference', source, 1, 'stable-image-A');
assert.equal(ref.id, 'stable-image-A');
assert.equal(ref.current, 1);
assert.equal(visualStatus(ref), 'new');
let out = visualMessage([ref]);
assert.equal(out.images.length, 1);
assert.equal(out.sent[0].version, 1);
assert.match(out.context, /new reference/);
ref = { ...ref, sent: 1 };
assert.equal(visualStatus(ref), 'unchanged');
out = visualMessage([ref]);
assert.match(out.context, /NO changes since last shared version/);
assert.equal(out.images.length, 1, 'default reattaches image so provider sees context');
out = visualMessage([ref], false);
assert.equal(out.images.length, 0, 'explicit low-token mode skips unchanged image');
assert.match(out.context, /already exists in prior chat context/);
const disabled = { ...ref, active: false };
assert.equal(visualMessage([disabled]).images.length, 0);
assert.match(visualMessage([disabled]).context, /excluded by the user/);
ref = appendVersion(ref, { image: image('drawing-v2'), notes: ['red arrow at top left'] }, 'annotation', 2);
assert.equal(ref.current, 2);
assert.equal(visualStatus(ref), 'modified');
out = visualMessage([ref], false);
assert.equal(out.images[0].data, 'drawing-v2');
assert.match(out.context, /annotation\/drawing updated/);
assert.match(out.context, /red arrow/);
assert.equal(currentVersion(ref).purpose, 'annotation');
assert.equal(hasAnnotations(ref), true);
assert.equal(currentVersion(ref).annotationBaseVersion, 1);
const noMarks = { ...ref, annotationsVisible: false };
assert.equal(visibleVersion(noMarks).image.data, 'original');
assert.equal(visualMessage([noMarks]).images[0].data, 'original');
assert.match(visualMessage([noMarks]).context, /annotations HIDDEN/);
assert.equal(visualMessage([noMarks]).sent[0].annotationsVisible, false);
const annotatedAgain = appendVersion(ref, { image: image('drawing-v3') }, 'annotation', 10);
assert.equal(currentVersion(annotatedAgain).annotationBaseVersion, 1, 'new annotations keep original base');
assert.equal(visibleVersion({ ...annotatedAgain, annotationsVisible: false }).image.data, 'original');
ref = { ...ref, sent: 2 };
ref = appendVersion(ref, { image: image('replacement'), notes: [] }, 'replace', 3);
assert.equal(visualStatus(ref), 'replaced');
assert.match(visualMessage([ref]).context, /previous visual description no longer applies/);
const restored = restoreVersion(ref, 1, 4);
assert.equal(restored.current, 4);
assert.equal(restored.versions.length, 4);
assert.equal(currentVersion(restored).image.data, 'original');
assert.equal(currentVersion(ref).image.data, 'replacement', 'old history untouched');
assert.equal(visualStatus(restored), 'restored');
assert.strictEqual(restoreVersion(restored, 4), restored);
assert.equal(await sameVisual(currentVersion(ref), { image: image('replacement') }), true);
assert.equal(await sameVisual(currentVersion(ref), { image: image('other image') }), false);
const flat = { ...currentVersion(ref), pages: [{ id: 'page', name: 'original', els: [] }] };
assert.equal(await sameVisual(flat, { image: flat.image, pages: [{ id: 'page', name: 'changed', els: [] }] }), false,
  'editable board changes must not disappear when the raster output is unchanged');
assert.equal(await sameVisual(flat, { image: flat.image, pages: structuredClone(flat.pages) }), true,
  'identical board and image must remain a no-op');
// Hiding annotations changes the view Pi sees without destroying its layers.
let annotated = createReference('Sketch', { image: image('base') }, 10, 'B');
annotated = { ...annotated, sent: 1, sentActive: true };
annotated = appendVersion(annotated, { image: image('base-with-arrow'), notes: ['arrow'] }, 'annotation', 11);
const hidden = { ...annotated, annotationsVisible: false };
assert.equal(visibleVersion(hidden).image.data, 'base');
const hiddenPayload = visualMessage([hidden], false);
assert.equal(hiddenPayload.images[0].data, 'base', 'Pi sees the same view as the user');
const acknowledged = applyVisualSent([hidden], hiddenPayload.sent)[0];
assert.equal(visualStatus(acknowledged), 'unchanged');
assert.equal(visualPending({ ...acknowledged, annotationsVisible: true }), true);

// Exclusions and deletions must reach Pi even on an otherwise empty turn.
const excluded = { ...acknowledged, active: false };
assert.equal(visualPending(excluded), true);
const exclusion = visualMessage([excluded], false);
assert.equal(exclusion.images.length, 0);
assert.equal(exclusion.sent[0].active, false);
const acknowledgedExclusion = applyVisualSent([excluded], exclusion.sent)[0];
assert.equal(visualPending(acknowledgedExclusion), false);
const reactivated = { ...acknowledgedExclusion, active: true };
assert.equal(visualStatus(reactivated), 'reactivated');
assert.equal(visualPending(reactivated), true);
assert.match(visualMessage([reactivated], false).context, /INCLUDED AGAIN/);

const removed = { ...acknowledged, active: false, removed: true, versions: [] };
assert.equal(visualPending(removed), true);
const removal = visualMessage([removed]);
assert.equal(removal.images.length, 0, 'deleted references contain no image data');
assert.match(removal.context, /REMOVED permanently/);
assert.deepEqual(applyVisualSent([removed], removal.sent), [], 'delete tombstone clears after Pi acknowledgement');

console.log('VISUAL_REFERENCES_VERSIONING_CONTEXT_AND_NOOP_OK');
