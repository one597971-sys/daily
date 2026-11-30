import { build } from 'esbuild';
import { compile } from 'tailwindcss';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await cp('public', 'dist', { recursive: true });

await build({ entryPoints: ['src/main.tsx'], bundle: true, minify: true, outfile: 'dist/app.js', target: 'es2022', jsx: 'automatic',
  nodePaths: (process.env.NODE_PATH ?? '').split(':').filter(Boolean),
  define: { 'process.env.NODE_ENV': '"production"', __SUPABASE_URL__: JSON.stringify(process.env.SUPABASE_URL ?? ''), __SUPABASE_ANON_KEY__: JSON.stringify(process.env.SUPABASE_ANON_KEY ?? '') } });

// Tailwind v4: collect class candidates from source and compile only those
async function files(dir) { return (await Promise.all((await readdir(dir, { withFileTypes: true })).map((e) => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]))).flat(); }
const candidates = new Set();
for (const f of await files('src')) if (/\.tsx?$/.test(f)) for (const m of (await readFile(f, 'utf8')).split(/[\s"'`{}]+/)) if (m) candidates.add(m);
const css = await compile(await readFile('src/styles.css', 'utf8'), { base: process.cwd(), loadStylesheet: async (id) => {
  const file = require.resolve(id === 'tailwindcss' ? 'tailwindcss/index.css' : id);
  return { base: path.dirname(file), content: await readFile(file, 'utf8') };
} });
await writeFile('dist/app.css', css.build([...candidates]));
console.log('Built to dist/');
