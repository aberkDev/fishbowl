import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { useAnimations, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";
import { getFishSkinTexture } from "./fishTexture";
import { useFishVoiceStore } from "../host/fishVoiceStore";

const MODEL_URL = "/models/wubby.glb";
const BOWL_RADIUS = 1.6;
const TARGET_FISH_LENGTH = 1.1;

// Where a speaking fish moves to and faces the camera from — roughly the
// bowl's center, slightly up, so it reads as "stepping forward to talk."
const STAGE_POSITION = new THREE.Vector3(0, 0.1, 0);

export interface SwimmingFishProps {
  /** Tint applied to the body; the shared skin texture is grayscale shading only. */
  color?: string;
  /** Phase offset (radians) along the shared circular swim path, so multiple fish spread out instead of swimming on top of each other. */
  orbitPhase?: number;
  /** Multiplier on the orbit radius and on this fish's own size, for variety between instances sharing one bowl. */
  radiusScale?: number;
  sizeScale?: number;
  /** This fish's index (0/1/2) in useFishVoiceStore — which of the 3 "hosts" it is. */
  fishIndex?: 0 | 1 | 2;
}

/**
 * Wubby — a CC0 (public domain) rigged fish from BlendSwap, converted from
 * .blend to .glb for this project (see public/models/WUBBY_LICENSE.txt).
 * Its baked "Swimming" action is the body's undulating swim cycle; the
 * circular path around the bowl is driven here, independent of that clip.
 */
export function SwimmingFish({
  color = "#5fb3d9",
  orbitPhase = 0,
  radiusScale = 1,
  sizeScale = 1,
  fishIndex = 0,
}: SwimmingFishProps): JSX.Element {
  const group = useRef<THREE.Group>(null);
  const mouthRef = useRef<THREE.Mesh | null>(null);
  const { scene: sourceScene, animations } = useGLTF(MODEL_URL);
  const { scene: rootScene, camera } = useThree();
  const isSpeaking = useFishVoiceStore((s) => s.speakingFishIndex === fishIndex);
  const speakingAmplitude = useFishVoiceStore((s) => (s.speakingFishIndex === fishIndex ? s.speakingAmplitude : 0));

  // useGLTF caches and returns the *same* scene/skeleton instance on every
  // call for this URL — rendering it directly from more than one
  // <SwimmingFish> would make every fish move as a single shared object
  // instead of independent ones. SkeletonUtils.clone deep-clones the whole
  // hierarchy and rebinds the skinned mesh to its own cloned skeleton,
  // which a plain Object3D.clone() does not do correctly for a rigged,
  // animated model.
  const scene = useMemo(() => cloneSkeleton(sourceScene) as THREE.Group, [sourceScene]);
  // Rooted at `scene` (the model itself), not `group` (our own wrapper,
  // which lookAt() below rotates to face the swim/talk direction) — keeps
  // the GLTF animation's own transforms fully separate from ours, so
  // nothing about the clip can ever fight over `group`'s rotation.
  const { actions } = useAnimations(animations, scene);

  // The source model's scale is whatever Blender units it was authored
  // in — normalize by its own bounding box rather than hardcoding a
  // magic number, so this keeps working if the asset is ever swapped.
  const scale = useMemo(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxDimension = Math.max(size.x, size.y, size.z) || 1;
    return (TARGET_FISH_LENGTH * sizeScale) / maxDimension;
  }, [scene, sizeScale]);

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
    const root = group.current;
    if (!root) return;

    // Update from the *actual* scene root, not from `root` (this fish's own
    // wrapping group). Object3D.updateMatrixWorld uses its parent's
    // matrixWorld as-is rather than recomputing it first, so forcing it
    // from here only helps if every ancestor ABOVE `root` already has a
    // fresh matrixWorld too — not guaranteed the moment this effect fires,
    // and not something this component can see or control (FishbowlScene
    // wraps every fish in its own positioning groups). Forcing it from the
    // true top of the tree sidesteps that regardless of how this component
    // happens to be nested.
    rootScene.updateMatrixWorld(true);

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

      child.castShadow = true;

      // SkeletonUtils.clone (like Object3D.clone) copies the hierarchy
      // and geometry but not materials — every clone still points at the
      // *same* Material objects from the cached glTF, so tinting one
      // fish without cloning its material first would repaint every
      // other fish sharing this model.
      if (!Array.isArray(child.material)) {
        child.material = child.material.clone();
      }
      const material = child.material as THREE.MeshStandardMaterial;

      if (material?.name === "Wubby") {
        material.map = skin;
        material.color.set(color);
        material.needsUpdate = true;

        // The source model has no mouth at all — no mesh, no bone, no
        // blend shape (confirmed against its node/mesh names). This adds
        // a small flattened oval as a stand-in, purely in this mesh's own
        // local space (its geometry bounding box, not world position —
        // no orbit/rotation reasoning needed since it's parented directly
        // to the body and the model is known to face local +Z). The
        // useFrame loop below scales it on Y to fake an open/close
        // "talking" motion; it's a crude proxy, not real lip sync.
        if (!child.getObjectByName("SyntheticMouth")) {
          child.geometry.computeBoundingBox();
          const box = child.geometry.boundingBox;
          if (box) {
            const center = box.getCenter(new THREE.Vector3());
            const mouthWidth = (box.max.x - box.min.x) * 0.18;
            const mouth = new THREE.Mesh(
              new THREE.SphereGeometry(mouthWidth, 12, 8),
              new THREE.MeshBasicMaterial({ color: "#7a2630" }),
            );
            mouth.name = "SyntheticMouth";
            mouth.scale.set(1, 0.35, 0.4);
            mouth.position.set(center.x, box.min.y + (box.max.y - box.min.y) * 0.32, box.max.z * 0.92);
            child.add(mouth);
            mouthRef.current = mouth;
          }
        } else {
          mouthRef.current = child.getObjectByName("SyntheticMouth") as THREE.Mesh;
        }
      } else if (material?.name === "eyes.001" && !child.getObjectByName("SyntheticPupil")) {
        child.geometry.computeBoundingSphere();
        const sphere = child.geometry.boundingSphere;
        if (!sphere) return;

        // Do all the directional reasoning in world space, where
        // "outward" is unambiguous, then convert the single resulting
        // point back into this mesh's local space with worldToLocal —
        // which inverts the mesh's *full* matrix (translation, rotation,
        // and scale together) in one step. Earlier attempts tried to
        // decompose just the rotation out of matrixWorld and apply its
        // inverse, which silently breaks for the right eye specifically:
        // its world matrix has a negative determinant (the rig mirrors
        // the left eye to build the right one), which extractRotation
        // doesn't handle. worldToLocal sidesteps that decomposition
        // entirely.
        const worldBox = new THREE.Box3().setFromObject(child);
        const worldCenter = worldBox.getCenter(new THREE.Vector3());
        const worldSize = worldBox.getSize(new THREE.Vector3());
        const worldRadius = Math.max(worldSize.x, worldSize.y, worldSize.z) / 2 || sphere.radius;

        let worldOutward = new THREE.Vector3(0, 0, 1);
        if (bodyWorldPos) {
          const candidate = worldCenter.clone().sub(bodyWorldPos);
          if (candidate.lengthSq() > 1e-6) worldOutward = candidate.normalize();
        }

        const worldTarget = worldCenter.clone().addScaledVector(worldOutward, worldRadius * 0.8);
        const localTarget = child.worldToLocal(worldTarget.clone());

        const pupil = new THREE.Mesh(
          new THREE.SphereGeometry(sphere.radius * 0.45, 16, 16),
          new THREE.MeshBasicMaterial({ color: "#0b0b0b" }),
        );
        pupil.name = "SyntheticPupil";
        pupil.position.copy(localTarget);
        child.add(pupil);
      }
    });
  }, [scene, color, rootScene]);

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

    const t = clock.getElapsedTime() * 0.35 + orbitPhase;
    const radius = BOWL_RADIUS * 0.55 * radiusScale;
    const x = Math.cos(t) * radius;
    const z = Math.sin(t) * radius * 0.8;
    const y = Math.sin(t * 1.7) * 0.15; // gentle rise/dive, not a flat orbit

    if (isSpeaking) {
      // Step forward to a shared "stage" spot and turn to address the
      // camera directly, instead of continuing around the orbit path —
      // lerped rather than snapped so starting/stopping a line doesn't
      // visibly teleport the fish.
      node.position.lerp(STAGE_POSITION, 0.08);
      node.lookAt(camera.position);
    } else {
      // Lerp toward the orbit path's current point (rather than setting
      // it outright) so resuming after a line was just delivered eases
      // back in instead of snapping back onto the circle.
      node.position.lerp(new THREE.Vector3(x, y, z), 0.08);
      const nextT = t + 0.01;
      const nextX = Math.cos(nextT) * radius;
      const nextZ = Math.sin(nextT) * radius * 0.8;
      // lookAt() needs a *world*-space point, but nextX/y/nextZ are in
      // this fish's parent-local space (it sits inside FishbowlScene's
      // CENTERPIECE_Z-offset group) — passing them straight in made the
      // tiny per-frame orbit step get swamped by that offset, so the
      // computed direction was nearly constant regardless of which way
      // the fish actually was moving. Converting through the parent
      // fixes that; camera.position just above needs no such conversion
      // since the camera has no transformed parent of its own.
      const nextWorld = node.parent
        ? node.parent.localToWorld(new THREE.Vector3(nextX, y, nextZ))
        : new THREE.Vector3(nextX, y, nextZ);
      node.lookAt(nextWorld);
    }

    const mouth = mouthRef.current;
    if (mouth) {
      // Prefer the real amplitude sampled from the playing audio clip
      // (fishVoicePlayback.ts) — actual lip movement driven by the actual
      // words, not just a guess. speakingAmplitude stays 0 when the
      // browser's speech-synthesis fallback is talking instead (no audio
      // buffer to sample there), so fall back to the old generic
      // open/close oscillation in that case rather than a static mouth.
      const openAmount = isSpeaking
        ? speakingAmplitude > 0.02
          ? 0.1 + speakingAmplitude * 0.9
          : 0.35 + Math.abs(Math.sin(clock.getElapsedTime() * 9)) * 0.65
        : 0.08;
      mouth.scale.y = openAmount;
    }
  });

  return (
    <group ref={group} scale={scale}>
      {/* node.lookAt() above runs on a plain Group, not a camera/light —
          Object3D.lookAt's convention for those points local +Z (not -Z)
          at the target. The model is authored facing +Z too, so no extra
          flip is needed here; one used to be, and it quietly made every
          fish swim and talk tail-first until a fish stopped to address
          the camera head-on and it became obvious. */}
      <primitive object={scene} />
    </group>
  );
}

useGLTF.preload(MODEL_URL);
