import {
  newDraw3D,
  newSprite2D,
  PASS_KIND_NAMES,
  PassKind,
  readDraw3D,
  readScene3DHeader,
  readSprite,
  readSprites2DHeader,
  validatePacket,
} from './frame-packet.ts';

const hex = (n: number) => `0x${(n >>> 0).toString(16).padStart(8, '0')}`;
const f = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(4));

/** Human-readable representation of a frame packet, for debugging and diffs. */
export function dumpPacket(bytes: Uint8Array): string {
  const res = validatePacket(bytes);
  if (!res.ok) return `INVALID PACKET: ${res.error}\n`;
  const p = res.packet;
  const out: string[] = [];
  out.push(
    `R32F v${p.versionMajor}.${p.versionMinor} frame=${p.frame} flags=${hex(p.flags)} resgen=${p.resourceGeneration} bytes=${bytes.byteLength} passes=${p.passes.length}`,
  );
  for (const pass of p.passes) {
    out.push(`  [${pass.index}] ${PASS_KIND_NAMES[pass.kind]} flags=${pass.flags} clear=${hex(pass.clearRgba)} payload=@${pass.offset}+${pass.length}`);
    if (pass.kind === PassKind.Sprites2D) {
      const h = readSprites2DHeader(p, pass);
      out.push(
        `      virtual=${h.virtualWidth}x${h.virtualHeight} aspect=${h.displayAspect.join(':')} camera=(${f(h.cameraX)},${f(h.cameraY)}) zoom=${f(h.zoom)} rot=${f(h.rotation)} flags=${h.flags} sprites=${h.count}`,
      );
      const s = newSprite2D();
      for (let i = 0; i < h.count; i++) {
        readSprite(p, pass, i, s);
        out.push(
          `      sprite ${i}: atlas=${s.atlasId} src=(${s.srcX},${s.srcY},${s.srcW},${s.srcH}) pos=(${f(s.x)},${f(s.y)}) scale=(${f(s.scaleX)},${f(s.scaleY)}) rot=${f(s.rotation)} pivot=(${f(s.pivotX)},${f(s.pivotY)}) tint=${hex(s.tint)} layer=${s.layer} order=${s.order} flags=${hex(s.flags)}`,
        );
      }
    } else if (pass.kind === PassKind.Scene3D) {
      const h = readScene3DHeader(p, pass);
      out.push(
        `      internal=${h.internalWidth}x${h.internalHeight} aspect=${h.displayAspect.join(':')} fog=${hex(h.fogColor)} ${f(h.fogNear)}..${f(h.fogFar)} snap=${f(h.snapPrecision)} affine=${f(h.affine)} bits=${h.colorBits} dither=${h.dither}/${f(h.ditherStrength)} flags=${h.flags} draws=${h.count}`,
      );
      out.push(`      view=[${Array.from(h.view, f).join(' ')}]`);
      out.push(`      proj=[${Array.from(h.projection, f).join(' ')}]`);
      const d = newDraw3D();
      for (let i = 0; i < h.count; i++) {
        readDraw3D(p, pass, i, d);
        out.push(`      draw ${i}: mesh=${d.meshId} tex=${d.textureId} tint=${hex(d.tint)} flags=${d.flags} model=[${Array.from(d.model, f).join(' ')}]`);
      }
    } else {
      out.push('      (payload not interpreted by this reader version)');
    }
  }
  return `${out.join('\n')}\n`;
}
