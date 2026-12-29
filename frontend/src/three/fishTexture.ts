import * as THREE from "three";

/**
 * The source model (public/models/wubby.glb) ships with zero UV
 * coordinates and no image textures of its own — it only ever had flat
 * material colors (confirmed against the original .blend). A UV unwrap
 * was added during conversion (see the Blender export notes in
 * SwimmingFish.tsx) specifically so this procedural texture has
 * somewhere to map onto, instead of leaving the fish a flat single
 * color.
 *
 * Generated once and cached — not an asset fetch, just an offscreen
 * <canvas> drawn at module load.
 */
let cached: THREE.CanvasTexture | undefined;

export function getFishSkinTexture(): THREE.CanvasTexture {
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  // Countershading: darker teal "back", lighter cream "belly".
  const gradient = ctx.createLinearGradient(0, 0, 0, size);
  gradient.addColorStop(0, "#2f7a93");
  gradient.addColorStop(0.55, "#4fa8c2");
  gradient.addColorStop(1, "#ecdfb0");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  // Scattered scale-like speckles for surface detail.
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = 1.5 + Math.random() * 2.5;
    const shade = Math.random() > 0.5 ? "rgba(20,60,75,0.18)" : "rgba(255,255,255,0.15)";
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.6, Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fillStyle = shade;
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  cached = texture;
  return texture;
}
