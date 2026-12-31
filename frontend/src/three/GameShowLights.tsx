import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

const LIGHT_COUNT = 4;

// Each light's own overhead rig position only drifts slowly, for a touch
// of parallax — the dramatic, fast motion is the swept *target* below,
// not the fixtures themselves (same as a real stage rig: the lamp is
// bolted in place, the beam is what swings).
const RIG_RADIUS = 2.5;
const RIG_HEIGHT = 4.2;
const RIG_PERIOD = 14;

// The point each light aims at sweeps side to side across a wide stretch
// of the room (the bowl sits at local x=0 — see FishbowlScene) rather
// than orbiting tightly around it, so the beams visibly cross the bowl
// and swing on past it toward the sofa/armchair instead of just
// spotlighting one fixed spot.
const SWEEP_RANGE_X = 10;
const SWEEP_RANGE_Z = 3.5;
const SWEEP_PERIOD = 4;
const HUE_CYCLE_PERIOD = 3.5;

/**
 * Four spotlights whose aim point sweeps side to side past the fishbowl
 * and out into the room, color-cycling as they go — a nod to a game-show
 * stage rig's chasing, saturated search beams. Only on while the host is
 * in the lobby (see FishbowlScene/SceneLighting), where it's paired with
 * dimmed house lights so it reads as the dominant light.
 *
 * Rendered as a sibling of <Fishbowl/> inside FishbowlScene's centerpiece
 * group, so local (0,0,0) here is already the bowl's own center — the
 * sweep's x/z offsets below are relative to that, same convention
 * Fishbowl/SwimmingFish use.
 */
export function GameShowLights(): JSX.Element {
  const lightRefs = [
    useRef<THREE.SpotLight>(null!),
    useRef<THREE.SpotLight>(null!),
    useRef<THREE.SpotLight>(null!),
    useRef<THREE.SpotLight>(null!),
  ];
  const targetRefs = [
    useRef<THREE.Object3D>(null!),
    useRef<THREE.Object3D>(null!),
    useRef<THREE.Object3D>(null!),
    useRef<THREE.Object3D>(null!),
  ];

  // spotLight.target must point at an actual Object3D instance; wiring it
  // up as a plain prop (target-position=...) only sets its *initial*
  // value and fights with the per-frame imperative updates below, so
  // instead each light's target is assigned here, once both refs exist.
  useEffect(() => {
    lightRefs.forEach((lightRef, i) => {
      if (lightRef.current && targetRefs[i].current) {
        lightRef.current.target = targetRefs[i].current;
      }
    });
    // lightRefs/targetRefs hold useRef() results, individually stable
    // across renders — only the wrapping array literals are recreated
    // each render, which isn't a reason to re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    lightRefs.forEach((lightRef, i) => {
      const light = lightRef.current;
      const target = targetRefs[i].current;
      if (!light || !target) return;

      const phase = (i / LIGHT_COUNT) * Math.PI * 2;
      const spin = i % 2 === 0 ? 1 : -1;
      const rigAngle = (t / RIG_PERIOD) * Math.PI * 2 * spin + phase;
      light.position.set(Math.cos(rigAngle) * RIG_RADIUS, RIG_HEIGHT, Math.sin(rigAngle) * RIG_RADIUS);

      // Each light sweeps at the same period but a different phase (and
      // half of them sweeping the opposite way) so the beams cross paths
      // past the bowl instead of all swinging in lockstep.
      const sweep = (t / SWEEP_PERIOD) * Math.PI * 2 * spin + phase;
      target.position.set(Math.sin(sweep) * SWEEP_RANGE_X, 0, Math.cos(sweep * 0.7) * SWEEP_RANGE_Z);

      const hue = (((t / HUE_CYCLE_PERIOD + i / LIGHT_COUNT) % 1) + 1) % 1;
      light.color.setHSL(hue, 1, 0.5);
      // A hard, fast pulse on top of the color sweep, phase-staggered per
      // light — closer to a strobing stage rig than a gentle glow.
      light.intensity = 36 + Math.sin(t * 4 + phase) * 14;
    });
  });

  return (
    <>
      {lightRefs.map((lightRef, i) => (
        <group key={i}>
          <spotLight
            ref={lightRef}
            angle={0.22}
            penumbra={0.35}
            distance={28}
            // decay=2 (the physical default) is an inverse-square falloff
            // — over just the few scene units between a light and its
            // target, that crushed these down to near-nothing next to the
            // room's un-decayed directional/ambient lights. decay=0 keeps
            // full intensity out to `distance` instead, so the sweep
            // actually reads against the rest of the lighting.
            decay={0}
            intensity={36}
          />
          <object3D ref={targetRefs[i]} />
        </group>
      ))}
    </>
  );
}
