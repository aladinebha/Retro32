#version 300 es
precision highp float;
// Two steps of the glow. BRIGHT makes a small picture of what is bright; without it a picture is blurred in one direction.
uniform sampler2D uSrc;
uniform vec4 uStep;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 sum = vec3(0.0);
#ifdef BRIGHT
  // uStep: the size of a pixel of the small picture, and how bright it must be.
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec3 c = texture(uSrc, vUv + (vec2(float(x), float(y)) - 1.5) * 0.25 * uStep.xy).rgb;
    float b = max(c.r, max(c.g, c.b));
    sum += c * clamp((b - uStep.z) / (1.0 - uStep.z + 1e-3), 0.0, 1.0);
  }
  outColor = vec4(sum / 16.0, 1.0);
#else
  // uStep: from one place that is looked at to the next. The outermost is three times the usual deviation away.
  float all = 0.0;
  for (int i = -8; i <= 8; i++) {
    float x = float(i) * 0.375;
    float w = exp(-0.5 * x * x);
    sum += texture(uSrc, vUv + uStep.xy * float(i)).rgb * w;
    all += w;
  }
  outColor = vec4(sum / all, 1.0);
#endif
}
