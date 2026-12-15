import { describe, it, expect } from 'vitest';
import { JSDOM, VirtualConsole } from 'jsdom';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const umdPath = path.join(root, 'dist', 'insikt.umd.js');
const umd = fs.readFileSync(umdPath, 'utf8');

/** A fresh browser-like window with the script NOT loaded yet. */
function page() {
  const dom = new JSDOM('<!doctype html><body><h1 id="app">hello</h1></body>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'https://example.test/',
    virtualConsole: new VirtualConsole(), // keep jsdom's own error printing out of test output
  });
  const w = dom.window;
  w.fetch = () => Promise.resolve({ ok: true, status: 200, headers: { forEach() {}, get() { return null; } }, clone() { return this; }, text: async () => '{}' });
  return w;
}
const loaded = () => { const w = page(); w.eval(umd); return w; };
const html = (w) => w.document.body.innerHTML;

describe('importing in a non-browser environment (SSR)', () => {
  it('does not throw when required in plain Node', () => {
    execFileSync(process.execPath, ['-e', `require(${JSON.stringify(umdPath)})`], { stdio: 'pipe' });
  });
  it('does not throw when imported as ESM in plain Node', () => {
    const es = path.join(root, 'dist', 'insikt.es.js');
    execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify('file://' + es)})`], { stdio: 'pipe' });
  });
});

describe('in a browser', () => {
  it('exposes the documented API', () => {
    const w = loaded();
    for (const m of ['toggle', 'clear', 'destroy', 'init']) expect(typeof w.insikt[m], m).toBe('function');
    expect(typeof w.insikt.version).toBe('string');
  });

  it('captures console output, groups and tables', () => {
    const w = loaded();
    w.console.log('captured-message');
    w.console.warn('warn-message');
    w.console.error('error-message');
    expect(() => { w.console.group('grp-label'); w.console.log('inside'); w.console.groupEnd(); w.console.table([{ a: 1 }]); }).not.toThrow();
    for (const text of ['captured-message', 'warn-message', 'error-message', 'grp-label']) expect(html(w)).toContain(text);
  });

  it('captures uncaught errors', async () => {
    const w = loaded();
    w.eval("setTimeout(function () { throw new Error('thrown-in-timer'); }, 0)");
    await new Promise((r) => setTimeout(r, 200));
    expect(html(w)).toContain('thrown-in-timer');
  });

  it('never turns logged strings into live HTML elements', () => {
    const w = loaded();
    const payloads = ['<img id="pwn-img" src=x onerror=window.__pwn=1>', '<svg id="pwn-svg" onload=window.__pwn=1>', '<script id="pwn-script">window.__pwn=1</script>', '<b id="pwn-b">bold</b>'];
    for (const p of payloads) { w.console.log(p); w.console.error(p); w.console.warn({ key: p }); w.console.info([p]); }
    w.localStorage.setItem('<i id="pwn-key">k</i>', '<img id="pwn-store" src=x>');
    w.insikt.toggle();
    expect([...w.document.querySelectorAll('[id^="pwn-"]')].map((e) => e.id)).toEqual([]);
    expect(w.__pwn).toBeUndefined();
  });

  it('clear() empties the captured entries', () => {
    const w = loaded();
    w.console.log('to-be-cleared');
    w.insikt.clear();
    expect(html(w)).not.toContain('to-be-cleared');
  });

  it('loading the script twice does not duplicate the UI or the capture', () => {
    const w = page();
    w.eval(umd);
    const children = w.document.body.children.length;
    w.eval(umd);
    expect(w.document.body.children.length).toBe(children);
    w.console.log('only-once-marker');
    expect(html(w).split('only-once-marker').length - 1).toBe(1);
  });

  it('destroy() removes the UI and restores the page', () => {
    const w = page();
    const originalLog = w.console.log;
    w.eval(umd);
    const patched = w.console.log;
    expect(patched).not.toBe(originalLog);
    w.insikt.destroy();
    expect(w.document.getElementById('app')).not.toBeNull();
    expect(w.document.body.children.length).toBe(1);
    expect(w.console.log).not.toBe(patched);
  });

  it('init() starts INSIKT again after destroy()', () => {
    const w = loaded();
    w.insikt.destroy();
    expect(typeof w.insikt.init).toBe('function');
    w.insikt.init();
    expect(typeof w.insikt.toggle).toBe('function');
    w.console.log('after-reinit');
    expect(html(w)).toContain('after-reinit');
    expect(w.document.body.children.length).toBeGreaterThan(1);
  });

  it('init() while running is a harmless no-op', () => {
    const w = loaded();
    const children = w.document.body.children.length;
    w.insikt.init();
    expect(w.document.body.children.length).toBe(children);
  });

  it.todo('stops adding the legacy window.__dc* helper globals');
});

describe('package metadata', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

  it('the VERSION constant in the source matches package.json', () => {
    const src = fs.readFileSync(path.join(root, 'insikt.js'), 'utf8');
    expect(src.match(/const VERSION = '([^']+)'/)[1]).toBe(pkg.version);
  });

  it('install snippets in the README and docs pin the current version (update them on every release)', () => {
    for (const file of ['README.md', 'docs/index.html']) {
      const text = fs.readFileSync(path.join(root, file), 'utf8');
      expect(text, `${file} should pin insikt.js@${pkg.version}`).toContain(`insikt.js@${pkg.version}/dist/insikt.umd.js`);
      expect(text, `${file} still has an unpinned CDN URL`).not.toMatch(/insikt\.js\/dist\/insikt\.umd\.js/);
    }
  });

  it('the README bookmarklet is valid JavaScript', () => {
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
    const bookmarklet = readme.match(/^javascript:(.+)$/m)[1];
    expect(() => new Function(bookmarklet)).not.toThrow();
  });

  it('every file referenced by package.json exists after the build', () => {
    const refs = [pkg.main, pkg.module, pkg.types, pkg.unpkg, pkg.jsdelivr, pkg.exports['.'].types, pkg.exports['.'].import, pkg.exports['.'].require];
    for (const ref of refs) expect(fs.existsSync(path.join(root, ref)), ref).toBe(true);
    expect(fs.existsSync(path.join(root, 'LICENSE'))).toBe(true);
  });
});
