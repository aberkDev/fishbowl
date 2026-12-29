/**
 * A simple glass bowl + water fill.
 *
 * Deliberately NOT using `transmission` on these materials (the
 * physically-based glass/refraction feature of meshPhysicalMaterial).
 * Three.js renders transmission by re-rendering the scene behind the
 * surface into a blurred offscreen buffer each frame — with two stacked
 * transmissive surfaces (water + glass) both sampling the fish behind
 * them, this produced a genuinely blurry, double-ghosted look around the
 * fish. Plain transparent materials (no transmission pass) render crisp
 * at the cost of true refraction, which this app doesn't need.
 *
 * Also deliberately not using HDRI environment maps (drei's
 * <Environment> presets fetch from a CDN at runtime) — this keeps the
 * scene fully self-contained, no external asset fetch beyond the fish
 * model we ship ourselves.
 */
export function Fishbowl(): JSX.Element {
  return (
    <group>
      {/* Water fill — a sphere slightly smaller than the glass, open top.
          thetaStart/thetaLength take the BOTTOM portion of the sphere
          (theta=0 is the +Y pole), leaving the top open. */}
      <mesh position={[0, -0.05, 0]}>
        <sphereGeometry args={[1.55, 48, 32, 0, Math.PI * 2, Math.PI * 0.32, Math.PI * 0.68]} />
        <meshStandardMaterial
          color="#5fc3ea"
          roughness={0.15}
          metalness={0}
          transparent
          opacity={0.35}
          depthWrite={false}
          side={2}
        />
      </mesh>

      {/* Glass bowl shell */}
      <mesh position={[0, 0, 0]}>
        <sphereGeometry args={[1.6, 48, 32, 0, Math.PI * 2, Math.PI * 0.28, Math.PI * 0.72]} />
        <meshStandardMaterial
          color="#ffffff"
          roughness={0.05}
          metalness={0}
          transparent
          opacity={0.18}
          depthWrite={false}
          side={2}
        />
      </mesh>

      {/* Sand/gravel base */}
      <mesh position={[0, -1.45, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[1.1, 32]} />
        <meshStandardMaterial color="#d8c48a" roughness={1} />
      </mesh>
    </group>
  );
}
