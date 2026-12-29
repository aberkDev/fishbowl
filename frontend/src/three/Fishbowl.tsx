/**
 * A simple glass bowl + water fill. Deliberately not using HDRI
 * environment maps (drei's <Environment> presets fetch from a CDN at
 * runtime) — this keeps the scene fully self-contained, no external
 * asset fetch beyond the fish model we ship ourselves.
 */
export function Fishbowl(): JSX.Element {
  return (
    <group>
      {/* Water fill — a sphere slightly smaller than the glass, open top.
          thetaStart/thetaLength take the BOTTOM portion of the sphere
          (theta=0 is the +Y pole), leaving the top open. */}
      <mesh position={[0, -0.05, 0]}>
        <sphereGeometry args={[1.55, 48, 32, 0, Math.PI * 2, Math.PI * 0.32, Math.PI * 0.68]} />
        <meshPhysicalMaterial
          color="#bdeeff"
          transmission={0.9}
          roughness={0.05}
          thickness={0.6}
          ior={1.33}
          transparent
          opacity={0.3}
          side={2}
        />
      </mesh>

      {/* Glass bowl shell */}
      <mesh position={[0, 0, 0]}>
        <sphereGeometry args={[1.6, 48, 32, 0, Math.PI * 2, Math.PI * 0.28, Math.PI * 0.72]} />
        <meshPhysicalMaterial
          color="#ffffff"
          transmission={0.95}
          roughness={0.02}
          thickness={0.3}
          ior={1.45}
          transparent
          opacity={0.25}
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
