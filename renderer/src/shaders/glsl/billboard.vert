// Pictures in a 3D scene that look at the camera: their corners are worked out beforehand, in the world.
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aColor;
out vec2 vUv;
out vec4 vColor;
out float vFog;
void main() {
  vec4 viewPos = view * vec4(aPos, 1.0);
  vec4 clip = proj * viewPos;
  vUv = aUv;
  vColor = aColor;
  vFog = fogColor.w > 0.5 ? (-viewPos.z - fogParams.x) / (fogParams.y - fogParams.x) : 0.0;
  clip.z = clip.z * 2.0 - clip.w;
  gl_Position = clip;
}
