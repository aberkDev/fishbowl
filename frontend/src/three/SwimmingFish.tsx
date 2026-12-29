import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useAnimations, useGLTF } from "@react-three/drei";
import * as THREE from "three";

const MODEL_URL = "/models/wubby.glb";
const BOWL_RADIUS = 1.6;
const TARGET_FISH_LENGTH = 1.1;

/**
 * Wubby — a CC0 (public domain) rigged fish from BlendSwap, converted from
 * .blend to .glb for this project (see public/models/WUBBY_LICENSE.txt).
 * Its baked "Swimming" action is the body's undulating swim cycle; the
 * circular path around the bowl is driven here, independent of that clip.
 */
export function SwimmingFish(): JSX.Element {
  const group = useRef<THREE.Group>(null);
  const { scene, animations } = useGLTF(MODEL_URL);
  const { actions } = useAnimations(animations, group);

  // The source model's scale is whatever Blender units it was authored
  // in — normalize by its own bounding box rather than hardcoding a
  // magic number, so this keeps working if the asset is ever swapped.
  const scale = useMemo(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxDimension = Math.max(size.x, size.y, size.z) || 1;
    return TARGET_FISH_LENGTH / maxDimension;
  }, [scene]);

  useEffect(() => {
    const swim = actions["Swimming"];
    swim?.reset().play();
    return () => {
      swim?.stop();
    };
  }, [actions]);

  useFrame(({ clock }) => {
    const node = group.current;
    if (!node) return;

    const t = clock.getElapsedTime() * 0.35;
    const radius = BOWL_RADIUS * 0.55;
    const x = Math.cos(t) * radius;
    const z = Math.sin(t) * radius * 0.8;
    const y = Math.sin(t * 1.7) * 0.15; // gentle rise/dive, not a flat orbit

    // Face the direction of travel.
    const nextT = t + 0.01;
    const nextX = Math.cos(nextT) * radius;
    const nextZ = Math.sin(nextT) * radius * 0.8;
    node.position.set(x, y, z);
    node.lookAt(nextX, y, nextZ);
  });

  return (
    <group ref={group} scale={scale}>
      <primitive object={scene} />
    </group>
  );
}

useGLTF.preload(MODEL_URL);
