// Finds a local Chrome/Chromium for golden tests and benchmarks.
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export function chromePath(): string {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const env = process.env;
  const candidates =
    process.platform === 'win32'
      ? [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]
          .filter((d): d is string => Boolean(d))
          .map((d) => join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      : process.platform === 'darwin'
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
        : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error(`Chrome not found (tried ${candidates.join(', ')}); set CHROME_PATH`);
  return found;
}

/**
 * Software rendering flags for GPU-less CI machines. ANGLE must run on Vulkan
 * (SwiftShader) so WebGPU canvases can be presented; with
 * `--use-angle=swiftshader` the WebGPU device is destroyed on first canvas use.
 */
export const SOFTWARE_GPU_ARGS = [
  '--enable-unsafe-webgpu',
  '--enable-features=Vulkan',
  '--use-vulkan=swiftshader',
  '--use-angle=vulkan',
  '--use-webgpu-adapter=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-vulkan-fallback-to-gl-for-testing',
  '--ignore-gpu-blocklist',
];

/** What the golden, benchmark and adversarial tools start Chrome with: software rendering, and no Chrome sandbox (CI containers run as root). */
export const CHROME_ARGS = [...SOFTWARE_GPU_ARGS, '--no-sandbox'];
