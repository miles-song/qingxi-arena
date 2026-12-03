import {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir, copyFile} from 'node:fs/promises';

const root = dirname(fileURLToPath(import.meta.url));
const deps = resolve(root, '../characters');
const {build} = createRequire(resolve(deps,'package.json'))('esbuild');
const outdir = resolve(root,'public');
await mkdir(outdir,{recursive:true});
await build({
  absWorkingDir:root, entryPoints:['main.mjs','local-worker.mjs'], outdir, entryNames:'[name]', chunkNames:'scene-[hash]',
  bundle:true, splitting:true, minify:true, format:'esm', target:'es2022',
  nodePaths:[resolve(deps,'node_modules')], legalComments:'eof', logLevel:'info',
});
await copyFile(resolve(root,'style.css'),resolve(outdir,'style.css'));
