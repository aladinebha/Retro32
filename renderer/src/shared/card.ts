/** Which graphics card draws, as a person knows it. Browsers say it in their own ways, and some do not say it at all. */

/** Which one a page would like, on a computer that has two. */
export type CardWish = 'high-performance' | 'low-power';

/** Programs that draw without a graphics card. */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/i;

export const isSoftware = (name: string): boolean => SOFTWARE.test(name);

/**
 * The name out of what WebGL says: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)" is "NVIDIA GeForce RTX 4060".
 * Nothing when there is no name in it.
 */
export function cardName(said: string): string | undefined {
  const plain = said.trim().replace(/, or similar$/, '');
  const inside = /^ANGLE \((.*)\)$/s.exec(plain)?.[1];
  // The maker, the card, the driver. There can be commas in the last one.
  const card = inside === undefined ? plain : (inside.split(', ')[1] ?? inside);
  const name = card
    .replace(/^ANGLE Metal Renderer: /, '')
    .replace(/\s*\(0x[\da-f]+\)/gi, '')
    .replace(/\s+Direct3D.*$/, '')
    .replace(/\/PCIe.*$/, '')
    .replace(/\((R|TM)\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return /[a-z]{2}/i.test(name) && !/^(WebKit WebGL|Mozilla|Generic Renderer)$/i.test(name) ? name : undefined;
}

/** Chrome and Edge on Windows draw a page with the card of the browser whatever the page asks for, and only complain about being asked. */
export const mayAsk = (userAgent: string): boolean => !/Windows/.test(userAgent);

/** Asks WebGL for the name, for when WebGPU gives none. The canvas is gone again at once. */
export function askCardName(wish?: CardWish): string | undefined {
  try {
    const gl = document.createElement('canvas').getContext('webgl2', wish ? { powerPreference: wish } : {});
    if (!gl) return undefined;
    const more = gl.getExtension('WEBGL_debug_renderer_info');
    const said = String(gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return cardName(said);
  } catch {
    return undefined;
  }
}
