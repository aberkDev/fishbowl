import { Suspense, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment } from "@react-three/drei";
import { CameraIntro } from "./CameraIntro";
import { CameraSwivel } from "./CameraSwivel";
import { Fishbowl } from "./Fishbowl";
import { GameShowLights } from "./GameShowLights";
import { LivingRoom } from "./LivingRoom";
import { SceneLighting } from "./SceneLighting";
import { CENTERPIECE_Z } from "./sceneLayout";
import { SwimmingFish } from "./SwimmingFish";
import styles from "./FishbowlScene.module.css";

/**
 * The host screen's fullscreen backdrop: Wubby (times three, in blue,
 * purple, and orange) swimming in a glass fishbowl that sits on a side
 * table in a small stylized living room, filling the viewport behind
 * the host's own UI (which should render with a higher z-index /
 * position: relative on top of this). Self-contained (no HDRI/network
 * fetches beyond the model we ship), and deliberately not unit-tested
 * here — see vite.config.ts's coverage exclude comment for why (no real
 * WebGL context in jsdom).
 *
 * Opens on a pulled-back view of the whole room (establishing scale —
 * table, sofa, armchair, lamp, plant), then eases into the close-up
 * bowl-framing shot after a few seconds (see CameraIntro). While still
 * in the lobby it idles there with a slight side-to-side swivel, always
 * re-aimed at the bowl (see CameraSwivel); once the game starts it holds
 * that close framing exactly fixed — not something a viewer drags
 * around, so there's no OrbitControls.
 */
export interface FishbowlSceneProps {
  /** Lobby/waiting-room look (dim house lights, roaming GameShowLights) vs. the normal fully-lit room once the game actually starts — see SceneLighting. */
  lobby: boolean;
}

export function FishbowlScene({ lobby }: FishbowlSceneProps): JSX.Element {
  const [introDone, setIntroDone] = useState(false);

  return (
    <div className={styles.fullscreen}>
      {/* near/far and logarithmicDepthBuffer: the room is much larger in
          scale than the original close-up-only bowl scene, and the
          default camera far plane (1000) spread the depth buffer's
          precision thin enough across that range to z-fight/flicker on
          the furniture, especially during the wide establishing shot.
          Tightening far to what the room actually needs, plus a
          logarithmic depth buffer, fixes it without touching geometry. */}
      <Canvas
        camera={{ position: [30, 19, 64], fov: 58, near: 0.1, far: 180 }}
        gl={{ logarithmicDepthBuffer: true }}
        dpr={[1, 2]}
        shadows
      >
        <color attach="background" args={["#cdbd99"]} />
        <fog attach="fog" args={["#cdbd99", 30, 95]} />
        <SceneLighting lobby={lobby} />
        {/* A small synthetic "room" baked locally into an environment map
            (not drei's CDN-backed HDRI presets) so the glass bowl's
            clearcoat/reflectivity has something believable to reflect —
            without it, glass with no transmission just looks like flat
            tinted plastic. frames=1 bakes it once; nothing here animates. */}
        <Environment resolution={64} frames={1}>
          <mesh scale={10}>
            <sphereGeometry args={[1, 32, 32]} />
            <meshBasicMaterial color="#f3e6c8" side={1} />
          </mesh>
          <mesh position={[0, 6, 0]} scale={[6, 0.2, 6]}>
            <boxGeometry args={[1, 1, 1]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </Environment>
        <Suspense fallback={null}>
          <LivingRoom />
          {/* Sits on the same side table the rug is centered under —
              LivingRoom positions the table at this same Z offset. The
              small Y lift keeps the bowl's sand-base disc from sitting
              exactly coplanar with the tabletop surface underneath it,
              which otherwise z-fights/flickers. */}
          <group position={[0, 0.04, CENTERPIECE_Z]}>
            <Fishbowl />
            {lobby && <GameShowLights />}
            {/* Three instances of the same rigged model, spread evenly
                around the shared circular swim path (2π/3 apart) so they
                never swim on top of each other, with slightly different
                radius/size for visual variety. */}
            <SwimmingFish fishIndex={0} color="#2f6fd1" orbitPhase={0} radiusScale={0.85} sizeScale={0.9} />
            <SwimmingFish fishIndex={1} color="#9b4fd1" orbitPhase={(Math.PI * 2) / 3} radiusScale={1} sizeScale={1} />
            <SwimmingFish fishIndex={2} color="#ff8c1a" orbitPhase={(Math.PI * 4) / 3} radiusScale={1.1} sizeScale={0.85} />
          </group>
          {!introDone && <CameraIntro onDone={() => setIntroDone(true)} />}
          {introDone && lobby && <CameraSwivel />}
        </Suspense>
      </Canvas>
    </div>
  );
}
