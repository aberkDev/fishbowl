import { Suspense } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, OrbitControls } from "@react-three/drei";
import { Fishbowl } from "./Fishbowl";
import { SwimmingFish } from "./SwimmingFish";
import styles from "./FishbowlScene.module.css";

/**
 * The host screen's fullscreen backdrop: Wubby swimming in a glass
 * fishbowl, filling the viewport behind the host's own UI (which should
 * render with a higher z-index / position: relative on top of this).
 * Self-contained (no HDRI/network fetches beyond the model we ship), and
 * deliberately not unit-tested here — see vite.config.ts's coverage
 * exclude comment for why (no real WebGL context in jsdom).
 */
export function FishbowlScene(): JSX.Element {
  return (
    <div className={styles.fullscreen}>
      <Canvas camera={{ position: [0, 1.2, 4.2], fov: 45 }} dpr={[1, 2]}>
        <color attach="background" args={["#123447"]} />
        <ambientLight intensity={1.1} />
        <directionalLight position={[3, 5, 2]} intensity={2.4} />
        <directionalLight position={[-3, 2, -3]} intensity={0.8} />
        <hemisphereLight args={["#e8f7ff", "#2a3b4a", 0.8]} />
        {/* A small synthetic "room" baked locally into an environment map
            (not drei's CDN-backed HDRI presets) so the glass bowl's
            clearcoat/reflectivity has something believable to reflect —
            without it, glass with no transmission just looks like flat
            tinted plastic. frames=1 bakes it once; nothing here animates. */}
        <Environment resolution={64} frames={1}>
          <mesh scale={10}>
            <sphereGeometry args={[1, 32, 32]} />
            <meshBasicMaterial color="#cfeeff" side={1} />
          </mesh>
          <mesh position={[0, 6, 0]} scale={[6, 0.2, 6]}>
            <boxGeometry args={[1, 1, 1]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </Environment>
        <Suspense fallback={null}>
          <Fishbowl />
          {/* Three instances of the same rigged model, spread evenly
              around the shared circular swim path (2π/3 apart) so they
              never swim on top of each other, with slightly different
              radius/size for visual variety. */}
          <SwimmingFish color="#2f6fd1" orbitPhase={0} radiusScale={0.85} sizeScale={0.9} />
          <SwimmingFish color="#9b4fd1" orbitPhase={(Math.PI * 2) / 3} radiusScale={1} sizeScale={1} />
          <SwimmingFish color="#ff8c1a" orbitPhase={(Math.PI * 4) / 3} radiusScale={1.1} sizeScale={0.85} />
        </Suspense>
        <OrbitControls
          enablePan={false}
          enableZoom={false}
          minPolarAngle={Math.PI / 3}
          maxPolarAngle={Math.PI / 2.1}
          autoRotate
          autoRotateSpeed={0.6}
        />
      </Canvas>
    </div>
  );
}
