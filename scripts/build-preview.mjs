// Baut eine Vorschau der Controller-Werkstatt nach preview/:
// Business-Teil + Demo-Controller, ohne das Kalibrier-Tool.
// Aufruf: npm run preview
import { rollup } from 'rollup';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import * as sass from 'sass';
import fs from 'fs/promises';

const OUT = 'preview';
await fs.rm(OUT, { recursive: true, force: true });
await fs.mkdir(OUT, { recursive: true });

const bundle = await rollup({ input: 'js/business/preview.js', plugins: [nodeResolve()] });
await bundle.write({ file: `${OUT}/app.js`, format: 'iife' });
await bundle.close();

// 3D-Ansicht der Reparatur-Anleitung
const guide = await rollup({ input: 'js/anleitung3d/index.js', plugins: [nodeResolve()] });
await guide.write({ file: `${OUT}/guide3d.js`, format: 'es', inlineDynamicImports: true });
await guide.close();
await fs.mkdir(`${OUT}/assets`, { recursive: true });
await fs.copyFile('assets/ps5-gehaeuse.glb', `${OUT}/assets/ps5-gehaeuse.glb`);

const css = sass.compile('scss/business.scss', { style: 'expanded', silenceDeprecations: ['global-builtin'] }).css;
await fs.writeFile(`${OUT}/app.css`, css);

let html = await fs.readFile('index.html', 'utf8');
const start = html.indexOf('<!-- TOOL:START -->');
const end = html.indexOf('<!-- TOOL:END -->');
if (start < 0 || end < 0) throw new Error('TOOL-Markierungen fehlen in index.html');
html = html.slice(0, start) + `
        <div class="bz-card">
          <h2 style="font-size:20px;font-weight:400">Kalibrier-Tool</h2>
          <p class="bz-muted">Das eigentliche Kalibrier-Tool braucht einen echten Controller per USB-Kabel und läuft nur auf der richtigen Webseite am PC
          (Chrome oder Edge). In dieser Vorschau kannst du den geführten Reparatur-Modus mit dem <strong>Demo-Controller</strong> ausprobieren.</p>
        </div>
` + html.slice(end + '<!-- TOOL:END -->'.length);
html = html
  .replace('<script type="module" src="js/core.js"></script>', '<script src="app.js" defer></script>')
  .replace('<link rel="stylesheet" href="css/main.css">', '')
  .replace('<link rel="stylesheet" href="css/finetune.css">', '')
  .replace('<link rel="stylesheet" href="css/business.css">', '<link rel="stylesheet" href="app.css">')
  .replace(/<link rel="(apple-touch-icon|icon|manifest|shortcut icon)"[^>]*>\n?/g, '')
  .replace('<title>Controller Werkstatt</title>', '<title>Controller Werkstatt (Vorschau)</title>')
  .replace('<div class="bz-memory-note">', `<div class="bz-preview-note"><i class="fas fa-eye"></i> <span><strong>Vorschau.</strong> Bitte nur Testdaten eingeben. Sicherung, Excel-Export und Prüfbericht funktionieren hier nicht – auf der echten Seite schon.</span></div>
      <div class="bz-memory-note">`);
await fs.writeFile(`${OUT}/index.html`, html);
console.log('Vorschau gebaut in', OUT);
