import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateDesktopIcon, renderKoernerIconPng } from './generate-app-icon.mjs';

export function patchAndroidManifest(xml) {
  let out = xml;

  const requiredPermissions = [
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
  ];

  for (const perm of requiredPermissions) {
    const matchName = perm.match(/android:name="([^"]+)"/)?.[1];
    if (matchName && !out.includes(matchName)) {
      out = out.replace('</manifest>', `    ${perm}\n</manifest>`);
    }
  }

  if (!out.includes('glEsVersion')) {
    out = out.replace(
      '</manifest>',
      '    <uses-feature android:glEsVersion="0x00030000" android:required="false" />\n</manifest>'
    );
  }

  if (!out.includes('android:hardwareAccelerated')) {
    out = out.replace('<application', '<application\n        android:hardwareAccelerated="true"');
  }
  if (!out.includes('android:largeHeap')) {
    out = out.replace('<application', '<application\n        android:largeHeap="true"');
  }

  return out;
}

export function patchMainActivity(source) {
  if (source.includes('setMediaPlaybackRequiresUserGesture')) {
    return source;
  }

  const isKotlin = source.includes('class MainActivity') && !source.includes('public class MainActivity');
  if (isKotlin) {
    const importsBlock = source.includes('import android.os.Bundle')
      ? ''
      : 'import android.os.Bundle\n';
    const overrideSnippet = `
    override fun onStart() {
        super.onStart()
        bridge?.webView?.settings?.mediaPlaybackRequiresUserGesture = false
    }
`;
    let patched = importsBlock + source;
    const lastBrace = patched.lastIndexOf('}');
    if (lastBrace !== -1) {
      patched = `${patched.slice(0, lastBrace)}${overrideSnippet}\n}`;
    }
    return patched;
  }

  const snippet = `
    @Override
    public void onStart() {
        super.onStart();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        }
    }
`;
  const lastBrace = source.lastIndexOf('}');
  if (lastBrace !== -1) {
    return `${source.slice(0, lastBrace)}${snippet}\n}`;
  }
  return source;
}

async function findMainActivity(javaRoot) {
  const stack = [javaRoot];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = await fs.readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name === 'MainActivity.java' || entry.name === 'MainActivity.kt') {
        return full;
      }
    }
  }
  return null;
}

async function installAndroidMipmapIcons(resDir) {
  const densities = [
    ['mipmap-mdpi', 48],
    ['mipmap-hdpi', 72],
    ['mipmap-xhdpi', 96],
    ['mipmap-xxhdpi', 144],
    ['mipmap-xxxhdpi', 192],
  ];

  for (const [folder, size] of densities) {
    const targetDir = path.join(resDir, folder);
    await fs.mkdir(targetDir, { recursive: true });
    const png = renderKoernerIconPng(size);
    await fs.writeFile(path.join(targetDir, 'ic_launcher.png'), png);
    await fs.writeFile(path.join(targetDir, 'ic_launcher_round.png'), png);
    await fs.writeFile(path.join(targetDir, 'ic_launcher_foreground.png'), png);
  }
}

export async function prepareAndroidProject(rootDir = process.cwd()) {
  await generateDesktopIcon(path.join(rootDir, 'build', 'icon.png'), 512);

  const androidAppDir = path.join(rootDir, 'android', 'app', 'src', 'main');
  const manifestPath = path.join(androidAppDir, 'AndroidManifest.xml');
  const manifestExists = await fs
    .access(manifestPath)
    .then(() => true)
    .catch(() => false);

  if (!manifestExists) {
    throw new Error(`Android project not found at ${manifestPath}. Run "npx cap add android" first.`);
  }

  const rawManifest = await fs.readFile(manifestPath, 'utf8');
  const nextManifest = patchAndroidManifest(rawManifest);
  if (nextManifest !== rawManifest) {
    await fs.writeFile(manifestPath, nextManifest, 'utf8');
  }

  const mainActivityPath = await findMainActivity(path.join(androidAppDir, 'java'));
  if (mainActivityPath) {
    const rawActivity = await fs.readFile(mainActivityPath, 'utf8');
    const nextActivity = patchMainActivity(rawActivity);
    if (nextActivity !== rawActivity) {
      await fs.writeFile(mainActivityPath, nextActivity, 'utf8');
    }
  }

  await installAndroidMipmapIcons(path.join(androidAppDir, 'res'));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  await prepareAndroidProject();
  console.log('Android Capacitor project prepared successfully.');
}
