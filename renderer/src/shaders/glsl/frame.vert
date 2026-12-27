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
  vec4 lamps[24];
  vec4 wet;
  vec4 wet2;
  vec4 eye;
  vec4 ground;
};

// The light in the shade: the colour of the sky for what looks up, that of the ground for what looks down.
vec3 shade(vec3 n) {
  return mix(ground.rgb, ambient.rgb, n.y * 0.5 + 0.5);
}

// What the lamps add: (reach) x (cone) x (how much a side is turned to them).
vec3 lampLight(vec3 at, vec3 n) {
  vec3 sum = vec3(0.0);
  int count = int(shadow2.z);
  for (int i = 0; i < count; i++) {
    vec4 place = lamps[i * 3];
    vec4 cone = lamps[i * 3 + 1];
    vec3 to = place.xyz - at;
    float d = length(to);
    float near = clamp(1.0 - (d * d) / (place.w * place.w), 0.0, 1.0);
    vec3 l = to / max(d, 1e-4);
    float inside = cone.w <= -1.0 ? 1.0 : smoothstep(cone.w, mix(cone.w, 1.0, 0.25), dot(-l, cone.xyz));
    sum += lamps[i * 3 + 2].rgb * (near * near * inside * max(dot(n, l), 0.0));
  }
  return sum;
}
