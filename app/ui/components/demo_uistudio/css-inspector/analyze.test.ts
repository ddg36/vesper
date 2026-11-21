import assert from 'node:assert/strict';
import { cssRuleSummaries, patchCssRule } from './analyze.ts';

const source = '.card { color: #ffffff; padding: 8px; }\n.other { color: #123456; }';
const rules = cssRuleSummaries(source, 'ui/app.css');
assert.equal(rules.length, 2);
assert.equal(rules[0].selector, '.card');
assert.equal(rules[0].file, 'ui/app.css');
assert.equal(rules[0].value.padding, 8);
assert.equal(patchCssRule(source, rules[0], rules[0].value, rules[0].value), source);
const result = patchCssRule(source, rules[0], rules[0].value, { ...rules[0].value, color: '#abcdef' });
assert.match(result, /^\.card \{ color: #abcdef; padding: 8px; \}/);
assert.ok(result.endsWith('.other { color: #123456; }'));

const priorityCss = '.notice { color: #abc !important; padding: 8px; }';
const priorityRule = cssRuleSummaries(priorityCss, 'priority.css')[0];
assert.equal(priorityRule.value.color, '#abc');
const priorityEdited = patchCssRule(priorityCss, priorityRule, priorityRule.value, { ...priorityRule.value, color: '#ff0000' });
assert.equal(priorityEdited, '.notice { color: #ff0000 !important; padding: 8px; }');

const mixed = '.notice { color: #333; color: #abc !important; color: #777; }';
const mixedRule = cssRuleSummaries(mixed, 'mixed.css')[0];
const mixedPatched = patchCssRule(mixed, mixedRule, mixedRule.value, { ...mixedRule.value, color: '#f00' });
assert.equal(mixedPatched, '.notice { color: #333; color: #f00 !important; color: #777; }');

const keyframes = '@keyframes fade { from { opacity: 0; } to { opacity: 1; } }';
assert.deepEqual(cssRuleSummaries(keyframes, 'fade.css'), []);

const nested = '@media (max-width: 600px) { .notice { color: #abc; } }';
assert.equal(cssRuleSummaries(nested, 'responsive.css')[0].selector, '.notice');
assert.equal(cssRuleSummaries(nested, 'responsive.css')[0].value.color, '#abc');

const many = Array.from({ length: 70 }, (_, i) => '.rule-' + i + ' { padding: 2px; }').join('\n');
assert.equal(cssRuleSummaries(many, 'many.css').length, 70);

const quoted = '.label::after { content: "{;};"; color: #aaa; } .next { color: #bbb; }';
const quotedRules = cssRuleSummaries(quoted, 'strings.css');
assert.equal(quotedRules.length, 2);
assert.equal(quotedRules[0].selector, '.label::after');
assert.equal(quotedRules[1].selector, '.next');

const commented = '/* intro */\n\n.notice { color: #abc; }';
assert.equal(cssRuleSummaries(commented, 'commented.css')[0].line, 3);
