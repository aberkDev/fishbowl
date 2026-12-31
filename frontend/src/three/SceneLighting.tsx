import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CENTERPIECE_Z } from "./sceneLayout";

// The room's normal, fully-lit intensities — unchanged from what
// FishbowlScene used to hardcode directly.
const AMBIENT_BASE = 0.9;
const KEY_LIGHT_BASE = 2.2;
const FILL_LIGHT_BASE = 0.6;
const HEMI_BASE = 0.7;

// How dim the room gets while waiting in the lobby — low enough that the
// roaming GameShowLights (see FishbowlScene) read as the dominant light
// source, not just an accent on top of an already-bright room.
const LOBBY_DIM_FACTOR = 0.3;

// Per-frame interpolation toward the target intensity, same fixed-alpha
// lerp-per-frame convention SwimmingFish.tsx uses for its own easing —
// a few seconds to fade rather than an abrupt snap when the game starts.
const FADE_ALPHA = 0.03;

/**
 * Owns every "house light" in the scene (ambient/directional/hemisphere)
 * and fades them between a dim lobby look and the normal fully-lit one,
 * so the room visibly darkens while players are joining — handing the
 * spotlight (literally) to GameShowLights — and brightens back up the
 * moment the game actually starts.
 */
export function SceneLighting({ lobby }: { lobby: boolean }): JSX.Element {
  const ambientRef = useRef<THREE.AmbientLight>(null!);
  const keyLightRef = useRef<THREE.DirectionalLight>(null!);
  const fillLightRef = useRef<THREE.DirectionalLight>(null!);
  const hemiLightRef = useRef<THREE.HemisphereLight>(null!);

  useFrame(() => {
    const factor = lobby ? LOBBY_DIM_FACTOR : 1;
    if (ambientRef.current) {
      ambientRef.current.intensity += (AMBIENT_BASE * factor - ambientRef.current.intensity) * FADE_ALPHA;
    }
    if (keyLightRef.current) {
      keyLightRef.current.intensity += (KEY_LIGHT_BASE * factor - keyLightRef.current.intensity) * FADE_ALPHA;
    }
    if (fillLightRef.current) {
      fillLightRef.current.intensity += (FILL_LIGHT_BASE * factor - fillLightRef.current.intensity) * FADE_ALPHA;
    }
    if (hemiLightRef.current) {
      hemiLightRef.current.intensity += (HEMI_BASE * factor - hemiLightRef.current.intensity) * FADE_ALPHA;
    }
  });

  return (
    <>
      <ambientLight ref={ambientRef} intensity={AMBIENT_BASE} />
      {/* The room's one shadow-casting light — a second shadow-casting
          light (fillLight) would double up overlapping shadows for little
          benefit. shadow-camera bounds/target are sized around the table
          and furniture cluster rather than the whole (much larger) floor,
          trading shadow coverage at the room's far edges for resolution
          where the camera actually spends its time. */}
      <directionalLight
        ref={keyLightRef}
        position={[3, 6, 3]}
        intensity={KEY_LIGHT_BASE}
        color="#fff4e0"
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-left={-20}
        shadow-camera-right={20}
        shadow-camera-top={15}
        shadow-camera-bottom={-15}
        shadow-camera-near={1}
        shadow-camera-far={40}
        target-position={[0, 0, CENTERPIECE_Z]}
      />
      <directionalLight ref={fillLightRef} position={[-4, 3, -2]} intensity={FILL_LIGHT_BASE} color="#dce8ff" />
      <hemisphereLight ref={hemiLightRef} args={["#fff6e6", "#8a764f", HEMI_BASE]} />
    </>
  );
}
