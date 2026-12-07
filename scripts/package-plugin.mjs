import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const out = join('release', 'saffron-plugin-telegram');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('saffron-plugin.json', join(out, 'saffron-plugin.json'));
mkdirSync(join(out, 'dist'), { recursive: true });
cpSync(join('dist', 'main.js'), join(out, 'dist', 'main.js'));
console.log(out);
