import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const buildConfig = JSON.parse(await readFile(new URL('../tsconfig.build.json', import.meta.url), 'utf8'));

test('loader package maps only the ESM, declaration, and classic public artifacts', () => {
  assert.equal(packageJson.browser, 'dist/panda-chat-widget-loader.js');
  assert.equal(packageJson.main, 'dist/panda-chat-widget-loader.js');
  assert.deepEqual(packageJson.exports, {
    '.': { import: './dist/index.js', types: './dist/index.d.ts' },
    './classic': './dist/panda-chat-widget-loader.js',
  });
  assert.equal(packageJson.scripts.test.includes('vite build --mode test-core'), true);
  assert.equal(packageJson.scripts.test.includes('test/declarations/tsconfig.json'), true);
});

test('build config emits declarations for the public API', () => {
  assert.equal(buildConfig.compilerOptions.declaration, true);
  assert.equal(buildConfig.compilerOptions.emitDeclarationOnly, true);
  assert.equal(buildConfig.compilerOptions.declarationDir, './dist');
});

test('ESM entry source remains side-effect-free', async () => {
  const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /window\b|PandaChatWidgetLoader|PandaChatWidgetConfig|document\.body|postMessage/);
  assert.match(source, /createPandaChatWidget/);
  assert.match(source, /PandaChatWidgetError/);
});

test('classic source retains globals and delegates authenticated control to the core', async () => {
  const source = await readFile(new URL('../src/classic.ts', import.meta.url), 'utf8');
  assert.match(source, /PandaChatWidgetLoader/);
  assert.match(source, /PandaChatWidgetConfig/);
  assert.match(source, /PandaChatWidget/);
  assert.match(source, /data-public-key|data-widget-key|data-site-key/);
  assert.doesNotMatch(source, /postMessage/);
});

test('production source exposes no public test hook spill', async () => {
  const sourceFiles = [
    '../src/types.ts', '../src/errors.ts', '../src/core.ts',
    '../src/normalize.ts', '../src/lease.ts', '../src/driver.ts',
    '../src/iframe-driver.ts', '../src/index.ts', '../src/classic.ts',
  ];
  for (const file of sourceFiles) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /__test|testHook|testDriver/, `${file} exposes a test hook`);
  }
});

test('iframe shell matches the SalesPanda floating panel and mobile dialog geometry', async () => {
  const source = await readFile(new URL('../src/iframe-driver.ts', import.meta.url), 'utf8');

  assert.match(source, /width: min\(480px,/);
  assert.match(source, /height: min\(704px,/);
  assert.match(source, /width: 40px;[\s\S]*height: 40px;/);
  assert.match(source, /PANDA_SPARKLE_PATHS/);
  assert.match(source, /border: 1px solid rgba\(255, 255, 255, 0\.72\);/);
  assert.match(source, /PANEL_DRAG_HANDLE_CLASS/);
  assert.match(source, /setPointerCapture\(event\.pointerId\)/);
  assert.match(source, /translate3d\(\$\{Math\.round\(position\.x\)\}px, \$\{Math\.round\(position\.y\)\}px, 0\)/);
  assert.match(source, /@media \(max-width: \$\{COMPACT_BREAKPOINT_PX - 1\}px\)/);
  assert.match(source, /\[data-state="open"\] \{[\s\S]*inset: 0;[\s\S]*width: 100vw;[\s\S]*height: 100dvh;/);
  assert.match(source, /\[data-state="open"\] \.\$\{PANEL_CLASS\} \{[\s\S]*border-radius: 0;[\s\S]*box-shadow: none;/);
});

test('fresh public artifacts exist and have their intended module formats', async () => {
  const dist = new URL('../dist/', import.meta.url);
  await access(new URL('index.js', dist));
  await access(new URL('index.d.ts', dist));
  await access(new URL('panda-chat-widget-loader.js', dist));

  const esm = await readFile(new URL('index.js', dist), 'utf8');
  assert.match(esm, /createPandaChatWidget/);
  assert.match(esm, /PandaChatWidgetError/);
  assert.match(esm, /^export\s*\{/m);
  assert.doesNotMatch(esm, /window\.PandaChatWidget/);

  const classic = await readFile(new URL('panda-chat-widget-loader.js', dist), 'utf8');
  assert.match(classic, /PandaChatWidgetLoader/);
  assert.doesNotMatch(classic, /^export |^import /m);
});

test('public declarations expose auth without internal controller or test seams', async () => {
  const declaration = await readFile(new URL('../dist/index.d.ts', import.meta.url), 'utf8');
  const typeDeclaration = await readFile(new URL('../dist/types.d.ts', import.meta.url), 'utf8');
  assert.match(declaration, /PandaChatWidgetLifecycle/);
  assert.match(declaration, /PandaChatWidgetError/);
  assert.match(declaration, /createPandaChatWidget/);
  assert.match(typeDeclaration, /signIn/);
  assert.match(typeDeclaration, /signOut/);
  assert.doesNotMatch(declaration, /createWidgetInstance|createWidgetController|createIframeDriver|__test/);
});
