import {
  newBillboard,
  newDraw3D,
  newSprite2D,
  PASS_KIND_NAMES,
  PassKind,
  readBillboard,
  readBones,
  readDraw3D,
  readFinish,
  readLight2D,
  readLight3D,
  readLights2DHeader,
  readScene3DHeader,
  readSprite,
  readSprites2DHeader,
  readTrailEdge,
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
        `      internal=${h.internalWidth}x${h.internalHeight} aspect=${h.displayAspect.join(':')} fog=${hex(h.fogColor)} ${f(h.fogNear)}..${f(h.fogFar)} snap=${f(h.snapPrecision)} affine=${f(h.affine)} bits=${h.colorBits} dither=${h.dither}/${f(h.ditherStrength)} flags=${h.flags} draws=${h.count} lights=${h.lightCount} billboards=${h.billboardCount} bones=${h.boneCount} trail=${h.trailCount} shade=${hex(h.ambient)}/${hex(h.ground)} haze=${f(h.haze)} wet=${f(h.wet.height)}m/${f(h.wet.strength)}/${f(h.wet.puddles)}/${f(h.wet.streaks)}/${f(h.wet.ripples)} shadow=${h.shadowSize}px/${f(h.shadowDistance)}m/${f(h.shadowStrength)}`,
      );
      out.push(`      view=[${Array.from(h.view, f).join(' ')}]`);
      out.push(`      proj=[${Array.from(h.projection, f).join(' ')}]`);
      const d = newDraw3D();
      for (let i = 0; i < h.count; i++) {
        readDraw3D(p, pass, i, d);
        out.push(
          `      draw ${i}: mesh=${d.meshId} tex=${d.textureId} tint=${hex(d.tint)} flags=${d.flags} glow=${d.glowId}/${f(d.glow)} skin=${hex(d.skin)} model=[${Array.from(d.model, f).join(' ')}]`,
        );
      }
      for (let i = 0; i < h.lightCount; i++) {
        const l = readLight3D(p, pass, i);
        out.push(
          `      light ${i}: pos=(${l.position.map(f).join(',')}) range=${f(l.range)} dir=(${l.direction.map(f).join(',')}) cone=${f(l.cone)} color=${hex(l.color)} intensity=${f(l.intensity)}`,
        );
      }
      const b = newBillboard();
      for (let i = 0; i < h.billboardCount; i++) {
        readBillboard(p, pass, i, b);
        out.push(
          `      billboard ${i}: atlas=${b.atlasId} src=(${b.srcX},${b.srcY},${b.srcW},${b.srcH}) pos=(${f(b.x)},${f(b.y)},${f(b.z)}) size=(${f(b.width)},${f(b.height)}) rot=${f(b.rotation)} tint=${hex(b.tint)} flags=${hex(b.flags)}`,
        );
      }
      const bones = readBones(p, pass);
      for (let i = 0; i < h.boneCount; i++) out.push(`      bone ${i}: [${Array.from(bones.subarray(i * 12, i * 12 + 12), f).join(' ')}]`);
      for (let i = 0; i < h.trailCount; i++) {
        const t = readTrailEdge(p, pass, i);
        out.push(
          `      trail edge ${i}: from=(${t.from.map(f).join(',')}) to=(${t.to.map(f).join(',')}) colors=${hex(t.colorFrom)},${hex(t.colorTo)} flags=${t.flags}`,
        );
      }
    } else if (pass.kind === PassKind.Lights2D) {
      const h = readLights2DHeader(p, pass);
      out.push(
        `      virtual=${h.virtualWidth}x${h.virtualHeight} aspect=${h.displayAspect.join(':')} camera=(${f(h.cameraX)},${f(h.cameraY)}) zoom=${f(h.zoom)} rot=${f(h.rotation)} ambient=${hex(h.ambient)} lights=${h.count}`,
      );
      for (let i = 0; i < h.count; i++) {
        const l = readLight2D(p, pass, i);
        out.push(`      light ${i}: pos=(${f(l.x)},${f(l.y)}) radius=${f(l.radius)} color=${hex(l.color)} intensity=${f(l.intensity)}`);
      }
    } else if (pass.kind === PassKind.Finish) {
      const h = readFinish(p, pass);
      out.push(
        `      glow=${f(h.glow)}/${f(h.glowThreshold)}/${f(h.glowSize)} grain=${f(h.grain)} vignette=${f(h.vignette)} fade=${f(h.fade)}/${hex(h.fadeColor)} seed=${h.seed} palette=${h.paletteMode}/${f(h.paletteDither)} [${h.palette.map(hex).join(' ')}]`,
      );
    } else {
      out.push('      (payload not interpreted by this reader version)');
    }
  }
  return `${out.join('\n')}\n`;
}
