import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

async function main() {
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'ui', 'main.ts')],
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    write: false,
  });

  const bundledJs = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
  const css = fs.readFileSync(path.join(ROOT, 'ui', 'styles.css'), 'utf8');
  const template = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8');

  // Inline theme corner alpha-mask PNGs as CSS custom properties (100% CSP-safe data URIs)
  const artKeys = ['native', 'paper', 'sage'];
  const artVars = artKeys
    .map((key) => {
      const pngPath = path.join(ROOT, 'assets', 'themes', `${key}-corner.png`);
      if (!fs.existsSync(pngPath)) {
        throw new Error(`Missing theme corner mask: ${pngPath}`);
      }
      const b64 = fs.readFileSync(pngPath).toString('base64');
      return `  --nr-art-${key}: url("data:image/png;base64,${b64}");`;
    })
    .join('\n');
  const artCss = `:root {\n${artVars}\n}\n\n`;

  // Use replacer functions so '$' sequences in minified JS/CSS are never expanded
  const finalHtml = template
    .replace('<!-- INLINE_STYLES -->', () => `<style>\n${artCss}${css}\n</style>`)
    .replace('<!-- INLINE_SCRIPT -->', () => `<script>\n${bundledJs}\n</script>`);

  const scriptOpen = finalHtml.indexOf('<script>');
  const scriptClose = finalHtml.lastIndexOf('</script>');
  if (scriptOpen === -1 || scriptClose === -1 || scriptClose <= scriptOpen) {
    throw new Error('Failed to locate inlined <script> block in output HTML');
  }
  const extractedJs = finalHtml.slice(scriptOpen + '<script>'.length, scriptClose);
  if (extractedJs.includes('<!doctype html>')) {
    throw new Error('Corrupted template expansion detected inside <script>');
  }
  new vm.Script(extractedJs);

  const distDir = path.join(ROOT, 'dist');
  fs.mkdirSync(distDir, { recursive: true });
  const outPath = path.join(distDir, 'app.html');
  fs.writeFileSync(outPath, finalHtml, 'utf8');

  const sizeKb = (Buffer.byteLength(finalHtml, 'utf8') / 1024).toFixed(1);
  console.log(`Built ${outPath} (${sizeKb} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
