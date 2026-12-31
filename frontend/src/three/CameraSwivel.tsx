import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { CLOSE_POSITION, CLOSE_TARGET } from "./CameraIntro";

const SWIVEL_AMPLITUDE = THREE.MathUtils.degToRad(14);
const SWIVEL_PERIOD_MS = 26000;

const UP = new THREE.Vector3(0, 1, 0);

/**
 * Idle motion for the lobby backdrop: once CameraIntro hands off, slowly
 * swivels the camera side to side around the fishbowl (always re-aiming
 * at CLOSE_TARGET) so the shot reads as "live" while players are joining,
 * rather than a frozen screenshot. Only mounted while lobby is true — see
 * FishbowlScene — and resets the camera back to the plain CLOSE_POSITION/
 * CLOSE_TARGET framing on unmount, so the shot is exactly fixed again once
 * the game actually starts.
 */
export function CameraSwivel(): null {
  const { camera } = useThree();
  const startRef = useRef<number | null>(null);

  useFrame((state) => {
    if (startRef.current === null) startRef.current = state.clock.elapsedTime * 1000;
    const elapsed = state.clock.elapsedTime * 1000 - startRef.current;

    const angle = Math.sin((elapsed / SWIVEL_PERIOD_MS) * Math.PI * 2) * SWIVEL_AMPLITUDE;
    const offset = CLOSE_POSITION.clone().sub(CLOSE_TARGET).applyAxisAngle(UP, angle);

    camera.position.copy(CLOSE_TARGET).add(offset);
    camera.lookAt(CLOSE_TARGET);
  });

  useEffect(() => {
    return () => {
      camera.position.copy(CLOSE_POSITION);
      camera.lookAt(CLOSE_TARGET);
    };
  }, [camera]);

  return null;
}
