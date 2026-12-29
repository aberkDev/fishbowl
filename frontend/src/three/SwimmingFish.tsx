import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useAnimations, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { getFishSkinTexture } from "./fishTexture";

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

  // The source file ships with solid material colors and no image
  // textures at all (confirmed against the original .blend — it never
  // had one). A UV unwrap was added during the .blend -> .glb conversion
  // specifically so this procedural skin texture has coordinates to map
  // onto, rather than leaving the body a single flat color.
  //
  // The eyes are a separate problem: each eye is actually a white
  // "eyes.001" sphere plus the original artist's own black "pupil.001"
  // disc (confirmed by logging each mesh's name/material while
  // debugging). That original pupil never became visible after export —
  // likely nested just inside the sclera surface rather than sitting on
  // it, so it's genuinely occluded, not merely z-fighting (a polygon
  // offset didn't fix it either). Rather than keep chasing a 2012 rigger's
  // exact intent, add a fresh small dark sphere on top of each eyes.001
  // mesh instead, positioned from that mesh's own bounding sphere so it
  // sits on the visible surface, and parented as its child so it inherits
  // the eye's own bone-driven swim animation for free.
  useEffect(() => {
    scene.updateMatrixWorld(true);

    // Reference point for "outward": the body mesh's own world position.
    // The vector from there to each eye approximates the direction that
    // eye bulges toward, which is a reasonable stand-in for forward
    // without needing to know the model's own authored axis convention.
    let bodyWorldPos: THREE.Vector3 | null = null;
    scene.traverse((child) => {
      if (child instanceof THREE.Mesh && (child.material as THREE.Material)?.name === "Wubby") {
        bodyWorldPos = child.getWorldPosition(new THREE.Vector3());
      }
    });

    const skin = getFishSkinTexture();
    scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const material = child.material as THREE.MeshStandardMaterial;
      if (material?.name === "Wubby") {
        material.map = skin;
        material.color.set("#ffffff");
        material.needsUpdate = true;
      } else if (material?.name === "eyes.001" && !child.getObjectByName("SyntheticPupil")) {
        child.geometry.computeBoundingSphere();
        const sphere = child.geometry.boundingSphere;
        if (!sphere) return;

        let outwardLocal = new THREE.Vector3(0, 0, 1);
        if (bodyWorldPos) {
          const eyeWorldPos = child.getWorldPosition(new THREE.Vector3());
          const worldOutward = eyeWorldPos.sub(bodyWorldPos);
          if (worldOutward.lengthSq() > 1e-6) {
            worldOutward.normalize();
            // Project the world-space direction onto this mesh's own local
            // axes (read straight from matrixWorld's columns) via dot
            // products, rather than inverting an extracted rotation — the
            // right eye's world matrix has a negative determinant (a
            // mirrored rig, confirmed by logging it), and extractRotation
            // assumes a proper rotation, silently producing garbage for a
            // mirrored transform.
            const m = child.matrixWorld.elements;
            const xAxis = new THREE.Vector3(m[0], m[1], m[2]).normalize();
            const yAxis = new THREE.Vector3(m[4], m[5], m[6]).normalize();
            const zAxis = new THREE.Vector3(m[8], m[9], m[10]).normalize();
            outwardLocal = new THREE.Vector3(
              worldOutward.dot(xAxis),
              worldOutward.dot(yAxis),
              worldOutward.dot(zAxis),
            ).normalize();
          }
        }

        const pupil = new THREE.Mesh(
          new THREE.SphereGeometry(sphere.radius * 0.45, 16, 16),
          new THREE.MeshBasicMaterial({ color: "#0b0b0b" }),
        );
        pupil.name = "SyntheticPupil";
        pupil.position.copy(sphere.center).addScaledVector(outwardLocal, sphere.radius * 0.8);
        child.add(pupil);
      }
    });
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
