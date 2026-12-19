/** Inverse-transpose of the upper 3x3 of a column-major 4x4, written as a padded mat4. */
export function normalMatrix(m: Float32Array, out: Float32Array, outOffset = 0): void {
  const a00 = m[0]!,
    a01 = m[1]!,
    a02 = m[2]!;
  const a10 = m[4]!,
    a11 = m[5]!,
    a12 = m[6]!;
  const a20 = m[8]!,
    a21 = m[9]!,
    a22 = m[10]!;
  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;
  let det = a00 * b01 + a01 * b11 + a02 * b21;
  det = det === 0 ? 0 : 1 / det;
  // inverse (column-major), then transpose while writing.
  const i00 = b01 * det,
    i01 = (-a22 * a01 + a02 * a21) * det,
    i02 = (a12 * a01 - a02 * a11) * det;
  const i10 = b11 * det,
    i11 = (a22 * a00 - a02 * a20) * det,
    i12 = (-a12 * a00 + a02 * a10) * det;
  const i20 = b21 * det,
    i21 = (-a21 * a00 + a01 * a20) * det,
    i22 = (a11 * a00 - a01 * a10) * det;
  const o = outOffset;
  out[o + 0] = i00;
  out[o + 1] = i10;
  out[o + 2] = i20;
  out[o + 3] = 0;
  out[o + 4] = i01;
  out[o + 5] = i11;
  out[o + 6] = i21;
  out[o + 7] = 0;
  out[o + 8] = i02;
  out[o + 9] = i12;
  out[o + 10] = i22;
  out[o + 11] = 0;
  out[o + 12] = 0;
  out[o + 13] = 0;
  out[o + 14] = 0;
  out[o + 15] = 1;
}
