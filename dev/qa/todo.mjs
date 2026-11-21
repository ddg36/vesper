// The checks still to run, kept on disk so a session woken by an alarm (or another agent) picks
// them up where they were: node dev/qa/todo.mjs [list | add "text" | done N | clear].
import fs from 'node:fs';

const FILE = new URL('../../users/development/qa/todo.json', import.meta.url);
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
const write = list => { fs.mkdirSync(new URL('.', FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(list, null, 2)); };
const [cmd = 'list', arg] = process.argv.slice(2);
const list = read();
if (cmd === 'add' && arg) { list.push({ text: arg, at: new Date().toISOString(), done: false }); write(list); }
if (cmd === 'done' && arg) { const item = list[Number(arg) - 1]; if (item) { item.done = true; write(list); } }
if (cmd === 'clear') write(list.filter(i => !i.done));
read().forEach((i, n) => console.log(`${n + 1}. ${i.done ? '✓' : '·'} ${i.text}`));
