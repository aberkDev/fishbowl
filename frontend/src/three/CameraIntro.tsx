import { useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { CENTERPIECE_Z } from "./sceneLayout";

const WIDE_POSITION = new THREE.Vector3(30, 19, 64);
const WIDE_TARGET = new THREE.Vector3(0, -3, 0);
// The close framing is calibrated relative to the bowl, which now sits
// CENTERPIECE_Z forward of the room's own origin — shifted here to match
// so the final shot still centers on the bowl instead of empty air.
// Exported so CameraSwivel can idle the lobby camera around this same
// resting shot once the intro hands off to it.
export const CLOSE_POSITION = new THREE.Vector3(0.5, 1.4, 6.8 + CENTERPIECE_Z);
export const CLOSE_TARGET = new THREE.Vector3(0, -0.6, CENTERPIECE_Z);

const HOLD_MS = 2500;
const PAN_MS = 2800;

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Establishes scale before focusing in: the scene starts pulled back far
 * enough to read as "a living room" (table, sofa, armchair, lamp, plant),
 * holds there briefly, then eases the camera in to the close-up framing
 * OrbitControls takes over at. Runs once on mount; OrbitControls isn't
 * mounted at all until this finishes, so the two never fight over the
 * camera on the same frame.
 *
 * Must be rendered inside the same <Suspense> boundary as the rest of
 * the scene (not as a Canvas-level sibling) — placed outside it, this
 * component's useFrame subscription never actually commits in this
 * app's React/R3F setup, so the camera silently never moves.
 */
export function CameraIntro({ onDone }: { onDone: () => void }): null {
  const { camera } = useThree();
  const startRef = useRef<number | null>(null);
  const doneRef = useRef(false);

  useFrame((state) => {
    if (doneRef.current) return;
    if (startRef.current === null) startRef.current = state.clock.elapsedTime * 1000;

    const elapsed = state.clock.elapsedTime * 1000 - startRef.current;

    if (elapsed < HOLD_MS) {
      camera.position.copy(WIDE_POSITION);
      camera.lookAt(WIDE_TARGET);
      return;
    }

    const t = Math.min((elapsed - HOLD_MS) / PAN_MS, 1);
    const eased = smoothstep(t);
    camera.position.lerpVectors(WIDE_POSITION, CLOSE_POSITION, eased);
    camera.lookAt(new THREE.Vector3().lerpVectors(WIDE_TARGET, CLOSE_TARGET, eased));

    if (t >= 1) {
      doneRef.current = true;
      onDone();
    }
  });

  return null;
}
