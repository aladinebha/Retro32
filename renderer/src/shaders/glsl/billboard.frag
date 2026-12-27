uniform sampler2D uTex;
in vec2 vUv;
in vec4 vColor;
in float vFog;
in float vHigh;
out vec4 outColor;
void main() {
  vec4 t = texture(uTex, vUv) * vColor;
  if (t.a <= 0.0 || vHigh < 0.0) discard;
  // What is far away in the fog is not seen, whichever way it is laid on.
  outColor = vec4(t.rgb, t.a * (1.0 - clamp(vFog, 0.0, 1.0)));
}
