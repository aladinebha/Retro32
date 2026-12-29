// The numbers of a 3D pass and of one draw (`renderer-3d/uniforms.ts`), and how a texture in true size is laid on. Put in front of the 3D shaders.
layout(std140) uniform Frame {
  mat4 view;
  mat4 proj;
  vec4 fogColor;
  vec4 fogParams;
  vec4 ambient;
  vec4 lightDir;
  vec4 lightColor;
  vec4 style;
  vec4 style2;
  vec4 shadow;
  vec4 shadow2;
  mat4 shadowMat;
  vec4 lamps[48];
  vec4 wet;
  vec4 wet2;
  vec4 eye;
  vec4 ground;
};

// The light in the shade: the colour of the sky for what looks up, that of the ground for what looks down.
vec3 shade(vec3 n) {
  return mix(ground.rgb, ambient.rgb, n.y * 0.5 + 0.5);
}

// What light from `l` leaves on the surface when it is smooth.
vec3 spark(vec3 n, vec3 v, vec3 l, float dull, vec3 own) {
  vec3 h = normalize(v + l);
  float nl = max(dot(n, l), 0.0);
  float nh = max(dot(n, h), 0.0);
  float a = dull * dull;
  float d = nh * nh * (a * a - 1.0) + 1.0;
  float k = dull * 0.5 + 0.1;
  float edge = 1.0 - max(dot(v, h), 0.0);
  vec3 f = own + (1.0 - own) * (edge * edge * edge * edge * edge);
  return f * min(a * a / (d * d) * nl / (4.0 * mix(max(dot(n, v), 0.0), 1.0, k) * mix(nl, 1.0, k)), 4.0);
}

// Whether a lamp is seen from a place: 1 it is. Only the shader of the colours looks.
#ifdef LAMP_RAYS
float lampFree(vec3 at, vec3 lamp, float much);
#else
float lampFree(vec3 at, vec3 lamp, float much) {
  return 1.0;
}
#endif

// The lamps that reach a surface: what it scatters, (reach) x (cone) x (how much a side is turned to them), and in `shiny` what a smooth one throws back.
// `list` says how many they are and which: four bits for each one.
vec3 lampsOn(vec3 at, vec3 n, vec3 v, float dull, vec3 back, bool smooth_, uvec3 list, out vec3 shiny) {
  vec3 soft = vec3(0.0);
  shiny = vec3(0.0);
  int count = int(list.x);
  for (int k = 0; k < count; k++) {
    int i = int(((k < 8 ? list.y : list.z) >> (uint(k & 7) * 4u)) & 15u) * 3;
    vec4 place = lamps[i];
    vec3 to = place.xyz - at;
    float far = dot(to, to);
    float reach = place.w * place.w;
    vec3 l = to * inversesqrt(max(far, 1e-8));
    float turned = dot(n, l);
    if (far >= reach || turned <= 0.0) continue;
    float much = 1.0 - far / reach;
    much *= much;
    vec4 cone = lamps[i + 1];
    if (cone.w > -1.0) much *= smoothstep(cone.w, mix(cone.w, 1.0, 0.25), dot(-l, cone.xyz));
    vec3 light = lamps[i + 2].rgb * much;
    vec3 thrown = smooth_ && much > 0.0 ? light * spark(n, v, l, dull, back) : vec3(0.0);
    vec3 both = light * turned + thrown;
    float open = lampFree(at, place.xyz, max(both.r, max(both.g, both.b)));
    soft += light * turned * open;
    shiny += thrown * open;
  }
  return soft;
}
