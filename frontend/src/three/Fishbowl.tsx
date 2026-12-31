/**
 * A glass bowl + water fill.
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
 * Realism instead comes from meshPhysicalMaterial's non-transmission
 * properties — clearcoat (a glossy top layer, like real glass) and ior
 * (affects Fresnel reflectance at grazing angles) — plus a believable
 * specular highlight/reflection, via the local procedural <Environment>
 * set up in FishbowlScene (no HDRI/network fetch, just a baked synthetic
 * room — see that file's comment), and two added details real bowls
 * have that a plain sphere doesn't: a rolled glass rim at the opening,
 * and a bright surface-tension highlight ring where the water meets air.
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
          color="#5fc3ea"
          roughness={0.1}
          metalness={0}
          clearcoat={1}
          clearcoatRoughness={0.1}
          ior={1.33}
          reflectivity={0.4}
          transparent
          opacity={0.38}
          depthWrite={false}
          side={2}
        />
      </mesh>

      {/* Water-line highlight — a thin bright ring at the water's surface,
          standing in for the meniscus/surface-tension highlight real
          water shows where it meets the glass. */}
      <mesh position={[0, -0.05 + 1.55 * Math.cos(Math.PI * 0.32), 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.55 * Math.sin(Math.PI * 0.32), 0.006, 8, 48]} />
        <meshStandardMaterial
          color="#eaffff"
          emissive="#eaffff"
          emissiveIntensity={0.12}
          roughness={0.2}
          transparent
          opacity={0.55}
        />
      </mesh>

      {/* Glass bowl shell */}
      <mesh position={[0, 0, 0]}>
        <sphereGeometry args={[1.6, 48, 32, 0, Math.PI * 2, Math.PI * 0.28, Math.PI * 0.72]} />
        <meshPhysicalMaterial
          color="#ffffff"
          roughness={0.03}
          metalness={0}
          clearcoat={1}
          clearcoatRoughness={0.05}
          ior={1.5}
          reflectivity={0.65}
          // Punches up how visible the baked <Environment> room is in the
          // glass's own reflections, on top of reflectivity's Fresnel
          // effect — without this the local env map barely showed at all.
          envMapIntensity={1.6}
          transparent
          opacity={0.2}
          depthWrite={false}
          side={2}
        />
      </mesh>

      {/* Rolled glass rim at the opening — a real fishbowl's lip is
          thicker/rounder than the thin shell, which reads as an
          unfinished edge without it. */}
      <mesh position={[0, 1.6 * Math.cos(Math.PI * 0.28), 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.6 * Math.sin(Math.PI * 0.28), 0.045, 16, 48]} />
        <meshPhysicalMaterial
          color="#ffffff"
          roughness={0.04}
          metalness={0}
          clearcoat={1}
          clearcoatRoughness={0.05}
          ior={1.5}
          reflectivity={0.65}
          envMapIntensity={1.6}
          transparent
          opacity={0.45}
        />
      </mesh>

      {/* Sand/gravel base — the one opaque surface in here, so it's also
          the one that actually receives a shadow usefully (the swimming
          fish above it). The glass shell/water above are transparent and
          deliberately left off castShadow/receiveShadow: the shadow map
          treats a mesh as fully opaque regardless of material opacity, so
          casting from them would paint a solid dark blob where the bowl's
          outline is instead of a believable glass shadow. */}
      <mesh position={[0, -1.45, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[1.1, 32]} />
        <meshStandardMaterial color="#d8c48a" roughness={1} />
      </mesh>
    </group>
  );
}
