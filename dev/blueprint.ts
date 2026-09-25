// "I like it" for a blueprint from the command line (the Studio's buttons
// call the same functions through the dev server):
//   node --experimental-strip-types dev/blueprint.ts check <name>   conflicts only
//   node --experimental-strip-types dev/blueprint.ts apply <name>   write the files
//   node --experimental-strip-types dev/blueprint.ts revert <name>  undo an apply
import { applyBlueprint, checkBlueprint, type Outcome, revertBlueprint } from './blueprints.ts';

const [command, name] = process.argv.slice(2);
const run = { check: checkBlueprint, apply: applyBlueprint, revert: revertBlueprint }[command as 'check'];
if (!run || !name) {
  console.error('usage: blueprint.ts check|apply|revert <name>');
  process.exit(2);
}
let outcome: Outcome;
try {
  outcome = run(name);
} catch (err) {
  outcome = { ok: false, message: (err as Error).message };
}
(outcome.ok ? console.log : console.error)(outcome.message);
process.exit(outcome.ok ? 0 : 1);
