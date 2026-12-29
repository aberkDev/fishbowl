import { Suspense } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Fishbowl } from "./Fishbowl";
import { SwimmingFish } from "./SwimmingFish";

/**
 * The hero visual on the home screen: Wubby swimming in a glass fishbowl.
 * Self-contained (no HDRI/network fetches beyond the model we ship), and
 * deliberately not unit-tested here — see vite.config.ts's coverage
 * exclude comment for why (no real WebGL context in jsdom).
 */
export function FishbowlScene(): JSX.Element {
  return (
    <Canvas camera={{ position: [0, 1.2, 4.2], fov: 45 }} dpr={[1, 2]}>
      <color attach="background" args={["#123447"]} />
      <ambientLight intensity={1.1} />
      <directionalLight position={[3, 5, 2]} intensity={2.4} />
      <directionalLight position={[-3, 2, -3]} intensity={0.8} />
      <hemisphereLight args={["#e8f7ff", "#2a3b4a", 0.8]} />
      <Suspense fallback={null}>
        <Fishbowl />
        <SwimmingFish />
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
  );
}
