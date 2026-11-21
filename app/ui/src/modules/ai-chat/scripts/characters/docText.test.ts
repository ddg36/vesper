import assert from 'node:assert/strict';
import { binary, xmlText } from './docText.ts';

assert.equal(xmlText('<w:body><w:p><w:r><w:t>Hello</w:t><w:tab/><w:t>world &amp; more</w:t></w:r></w:p><w:p><w:r><w:t>Line</w:t><w:br/><w:t>two</w:t></w:r></w:p></w:body>'), 'Hello\tworld & more\nLine\ntwo');
assert.equal(xmlText('<office:text><text:h>Title</text:h><text:p>Body&#233;</text:p></office:text>'), 'Title\nBodyé', 'OpenDocument too');
assert.ok(binary(new Uint8Array([0x50, 0x4b, 0x00, 0x01])));
assert.ok(!binary(new TextEncoder().encode('plain text, ñandú')));
