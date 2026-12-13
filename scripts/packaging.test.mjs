import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { renderKoernerIconPng } from './generate-app-icon.mjs';
import { patchAndroidManifest, patchMainActivity } from './prepare-android.mjs';

const require = createRequire(import.meta.url);
const {
  getMimeType,
  resolveStaticAssetPath,
  createDistServer,
} = require('../electron/static_server.cjs');

test('static server MIME types and path-traversal protection', () => {
  assert.equal(getMimeType('index.html'), 'text/html; charset=utf-8');
  assert.equal(getMimeType('stein_1780_fortepiano.glb'), 'model/gltf-binary');
  assert.equal(getMimeType('GoogleSans-400.woff2'), 'font/woff2');

  const distRoot = '/tmp/koerner-dist';
  assert.equal(resolveStaticAssetPath(distRoot, '/'), path.resolve(distRoot, 'index.html'));
  assert.equal(
    resolveStaticAssetPath(distRoot, '/assets/fonts/GoogleSans-400.woff2'),
    path.resolve(distRoot, 'assets/fonts/GoogleSans-400.woff2')
  );
  assert.equal(resolveStaticAssetPath(distRoot, '/../package.json'), null);
  assert.equal(resolveStaticAssetPath(distRoot, '/%2e%2e/package.json'), null);
});

test('static server serves files cleanly over 127.0.0.1 loopback', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'koerner-srv-'));
  await fs.mkdir(path.join(tmpDir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(tmpDir, 'index.html'), '<h1>Koerner</h1>', 'utf8');
  await fs.writeFile(path.join(tmpDir, 'assets', 'test.glb'), Buffer.from([1, 2, 3, 4]));

  const srv = createDistServer(tmpDir);
  const { origin } = await srv.start();
  try {
    const htmlRes = await fetch(`${origin}/`);
    assert.equal(htmlRes.status, 200);
    assert.equal(await htmlRes.text(), '<h1>Koerner</h1>');

    const glbRes = await fetch(`${origin}/assets/test.glb`);
    assert.equal(glbRes.status, 200);
    assert.equal(glbRes.headers.get('content-type'), 'model/gltf-binary');

    const traversalRes = await fetch(`${origin}/..%2fpackage.json`);
    assert.equal(traversalRes.status, 403);
  } finally {
    await srv.stop();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('PNG icon generator emits valid 512x512 RGBA PNG signature and dimensions', () => {
  const png = renderKoernerIconPng(512);
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR');
  assert.equal(png.readUInt32BE(16), 512);
  assert.equal(png.readUInt32BE(20), 512);
  assert.equal(png[24], 8);
  assert.equal(png[25], 6);
});

test('patchAndroidManifest and patchMainActivity inject hardware acceleration and autoplay cleanly and idempotently', () => {
  const baseManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="@string/app_name">
    </application>
</manifest>`;

  const patchedOnce = patchAndroidManifest(baseManifest);
  assert.match(patchedOnce, /android:hardwareAccelerated="true"/);
  assert.match(patchedOnce, /android:largeHeap="true"/);
  assert.match(patchedOnce, /android\.permission\.INTERNET/);
  assert.match(patchedOnce, /android\.permission\.MODIFY_AUDIO_SETTINGS/);
  assert.match(patchedOnce, /glEsVersion="0x00030000"/);

  const patchedTwice = patchAndroidManifest(patchedOnce);
  assert.equal(patchedTwice, patchedOnce);

  const baseJava = `package com.koernerhall.fortepiano;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {}`;
  const patchedJava = patchMainActivity(baseJava);
  assert.match(patchedJava, /setMediaPlaybackRequiresUserGesture\(false\)/);
  assert.equal(patchMainActivity(patchedJava), patchedJava);
});

test('Capacitor config, electron-builder config, and GitHub workflow contain required targets', async () => {
  const cap = JSON.parse(await fs.readFile(path.resolve('capacitor.config.json'), 'utf8'));
  assert.equal(cap.appId, 'com.koernerhall.fortepiano');
  assert.equal(cap.webDir, 'dist');
  assert.equal(cap.server.androidScheme, 'https');

  const eb = await fs.readFile(path.resolve('electron-builder.yml'), 'utf8');
  assert.match(eb, /main:\s*electron\/main\.cjs/);
  assert.match(eb, /target:\s*nsis/);
  assert.match(eb, /target:\s*portable/);
  assert.doesNotMatch(eb, /\$\{target\}/);
  assert.match(eb, /-Setup-\$\{arch\}\.\$\{ext\}/);
  assert.match(eb, /-Portable-\$\{arch\}\.\$\{ext\}/);

  const wf = await fs.readFile(path.resolve('.github/workflows/build-apk-exe.yml'), 'utf8');
  assert.match(wf, /build-windows-exe:/);
  assert.match(wf, /build-android-apk:/);
  assert.match(wf, /electron-builder --win --config electron-builder\.yml/);
  assert.match(wf, /\.\/gradlew assembleDebug assembleRelease/);
  assert.match(wf, /npm run build --ignore-scripts/);
  assert.match(wf, /android-actions\/setup-android@v4/);
  assert.match(wf, /packages:\s*'platform-tools platforms;android-34 build-tools;34\.0\.0'/);
  assert.match(wf, /actions\/upload-artifact@v4/);
});
