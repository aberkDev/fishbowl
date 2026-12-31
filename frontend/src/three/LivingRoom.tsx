/**
 * A simple stylized living room: floor, back wall, rug, and furniture —
 * all procedural primitive geometry (boxes/cylinders), matching the
 * low-poly/flat-shaded look of the bowl and fish rather than mixing in
 * a realistic/textured style. No external model or HDRI fetch, same
 * self-contained approach as the rest of this scene.
 *
 * Scaled against the fishbowl itself (1 unit ~= 10cm, since the bowl's
 * existing ~1.6-unit radius reads as a ~32cm-diameter bowl): a real
 * side table is taller and only moderately wider than a fishbowl, and a
 * sofa is several times the bowl's size — the first version of this
 * room had the table barely bigger than the bowl and a "sofa" smaller
 * than a dinner plate. Furniture below is authored with its own base at
 * local y=0 and placed via an outer position+scale, so each piece's
 * real-world-ish footprint only has to be reasoned about once.
 *
 * The side table's top surface is still at TABLE_TOP_Y, matching the
 * fishbowl's existing sand-base height (see Fishbowl.tsx) — the bowl
 * itself isn't repositioned or rescaled, only the room around it.
 */
import { CENTERPIECE_Z } from "./sceneLayout";

const TABLE_TOP_Y = -1.45;

// A real side table is roughly as tall as this bowl is wide.
const TABLE_HEIGHT = 4.3;
const FLOOR_Y = TABLE_TOP_Y - TABLE_HEIGHT;

const WOOD = "#8a6342";
const WOOD_DARK = "#6b4a30";
const FURNITURE_SCALE = 7;

function SideTable(): JSX.Element {
  const topRadius = 2.1;
  const topThickness = 0.2;
  // Slightly taller than the exact floor-to-tabletop-underside gap so the
  // legs overlap into the tabletop instead of just touching it — an exact
  // coincident seam there z-fights/flickers once the camera is far enough
  // away for depth-buffer precision to blur the two surfaces together.
  const legOverlap = 0.1;
  const legHeight = TABLE_HEIGHT - topThickness + legOverlap;
  const legY = FLOOR_Y + legHeight / 2;
  const legOffsets: Array<[number, number]> = [
    [1.5, 1.5],
    [1.5, -1.5],
    [-1.5, 1.5],
    [-1.5, -1.5],
  ];
  return (
    <group>
      <mesh position={[0, TABLE_TOP_Y - topThickness / 2, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[topRadius, topRadius, topThickness, 32]} />
        <meshStandardMaterial color={WOOD} roughness={0.5} />
      </mesh>
      {legOffsets.map(([x, z]) => (
        <mesh key={`${x}-${z}`} position={[x, legY, z]} castShadow receiveShadow>
          <cylinderGeometry args={[0.1, 0.1, legHeight, 12]} />
          <meshStandardMaterial color={WOOD_DARK} roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}

// Boxes like the arms/backrest below are authored to overlap the main
// cushion (a deliberate join, not two coplanar faces) but at the shallow
// angle where two surfaces intersect, standard depth-buffer precision
// still isn't enough to consistently pick a winner — it flickers frame to
// frame. polygonOffset nudges a mesh's depth test slightly toward the
// camera so it reliably wins that tie instead of coin-flipping on it.
const trimMaterialProps = {
  polygonOffset: true,
  polygonOffsetFactor: -4,
  polygonOffsetUnits: -4,
};

/** Authored with its base resting on local y=0; place via an outer <group position scale>. */
function Sofa(): JSX.Element {
  const fabric = "#5b7a8c";
  const fabricDark = "#466070";
  return (
    <group>
      <mesh position={[0, 0.35, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.6, 0.7, 1]} />
        <meshStandardMaterial color={fabric} roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.9, -0.4]} castShadow receiveShadow>
        <boxGeometry args={[2.6, 0.8, 0.3]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} {...trimMaterialProps} />
      </mesh>
      {/* Depth (z) deliberately a hair deeper than the seat's own 1-unit
          depth, not an exact match — with both at the same depth, the
          arm's front/back faces land exactly coplanar with the seat's
          over the x range where they overlap, which polygonOffset alone
          didn't reliably resolve (it biases depth by the triangle's
          screen-space slope, which varies with view angle, so two
          perfectly coincident planes can still flicker at some angles).
          Sticking out a hair in z sidesteps the coincidence instead of
          relying on that bias to always win. */}
      <mesh position={[-1.4, 0.6, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.3, 0.6, 1.08]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} {...trimMaterialProps} />
      </mesh>
      <mesh position={[1.4, 0.6, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.3, 0.6, 1.08]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} {...trimMaterialProps} />
      </mesh>
    </group>
  );
}

/** Also authored base-at-origin, same convention as Sofa. */
function ArmChair(): JSX.Element {
  const fabric = "#b4663f";
  const fabricDark = "#8f4f30";
  return (
    <group>
      <mesh position={[0, 0.3, 0]} castShadow receiveShadow>
        <boxGeometry args={[1, 0.6, 0.9]} />
        <meshStandardMaterial color={fabric} roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.95, -0.35]} castShadow receiveShadow>
        <boxGeometry args={[1, 0.7, 0.25]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} {...trimMaterialProps} />
      </mesh>
      {/* Same coincident-depth fix as Sofa's arms — see that comment —
          0.9 would otherwise exactly match the seat's own depth. */}
      <mesh position={[-0.5, 0.65, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.2, 0.5, 0.98]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} {...trimMaterialProps} />
      </mesh>
      <mesh position={[0.5, 0.65, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.2, 0.5, 0.98]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} {...trimMaterialProps} />
      </mesh>
    </group>
  );
}

function FloorLamp(): JSX.Element {
  return (
    <group>
      <mesh position={[0, 0.02, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.22, 0.22, 0.04, 24]} />
        <meshStandardMaterial color="#2b2b2b" roughness={0.5} metalness={0.3} />
      </mesh>
      <mesh position={[0, 0.9, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.03, 0.03, 1.8, 12]} />
        <meshStandardMaterial color="#2b2b2b" roughness={0.5} metalness={0.3} />
      </mesh>
      {/* Lampshade left off castShadow — it's also the point light's own
          fixture, and a shadow-casting shade mostly just blocks its own
          light's lower hemisphere oddly rather than reading as a shadow. */}
      <mesh position={[0, 2.05, 0]} receiveShadow>
        <cylinderGeometry args={[0.3, 0.42, 0.5, 24, 1, true]} />
        <meshStandardMaterial color="#f0dfb8" roughness={0.8} side={2} />
      </mesh>
      {/* distance is in world units and isn't affected by this group's own
          scale (a Points's falloff radius is a plain number, not part of
          the local-to-world transform) — sized up to match the room. */}
      <pointLight position={[0, 1.9, 0]} intensity={1.2} color="#ffdca0" distance={25} />
    </group>
  );
}

function PottedPlant(): JSX.Element {
  return (
    <group>
      <mesh position={[0, 0.25, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.28, 0.22, 0.5, 16]} />
        <meshStandardMaterial color="#b05b3b" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.75, 0]} castShadow receiveShadow>
        <sphereGeometry args={[0.4, 16, 16]} />
        <meshStandardMaterial color="#3f7a4a" roughness={0.8} />
      </mesh>
      <mesh position={[0.15, 1.1, 0.1]} castShadow receiveShadow>
        <sphereGeometry args={[0.28, 16, 16]} />
        <meshStandardMaterial color="#4a8c56" roughness={0.8} />
      </mesh>
    </group>
  );
}

export function LivingRoom(): JSX.Element {
  return (
    <group>
      {/* Floor — sized to comfortably fit the furniture below with real
          gaps between pieces (a first pass here crammed a 2m-ish sofa,
          its 7x-scaled arms included, right up against the rug). */}
      <mesh position={[0, FLOOR_Y, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[76, 36]} />
        <meshStandardMaterial color="#c9a876" roughness={0.9} />
      </mesh>

      {/* Back wall */}
      <mesh position={[0, FLOOR_Y + 11, -17]} receiveShadow>
        <planeGeometry args={[76, 22]} />
        <meshStandardMaterial color="#d7c9a3" roughness={1} />
      </mesh>

      {/* Rug under the side table — lifted enough off the floor plane to
          avoid the same depth-buffer flickering a near-zero gap caused at
          this scene's larger scale. */}
      <mesh position={[0, FLOOR_Y + 0.04, CENTERPIECE_Z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[5.5, 48]} />
        <meshStandardMaterial color="#9c3f3f" roughness={1} />
      </mesh>

      <group position={[0, 0, CENTERPIECE_Z]}>
        <SideTable />
      </group>

      {/* Each piece below is placed with several units of clearance from
          the rug/table and from its neighbors — the sofa alone, arms
          included, is about 22 units (2.2m) wide once scaled, so these
          offsets are deliberately generous rather than tight. */}
      <group position={[-16, FLOOR_Y, -4]} scale={FURNITURE_SCALE}>
        <Sofa />
      </group>
      {/* Pulled in toward the sofa (was clear across the room at x=22),
          with a generous gap kept from the sofa's own footprint, angled
          the other way from the first attempt so it opens back toward
          the sofa/rug instead of away from them. Brought up toward the
          camera (larger z is foreground here — see CameraIntro.tsx) to
          sit roughly level with the sofa instead of behind it. */}
      <group position={[8, FLOOR_Y, -5]} rotation={[0, -Math.PI / 3, 0]} scale={FURNITURE_SCALE}>
        <ArmChair />
      </group>
      <group position={[27, FLOOR_Y, -11]} scale={FURNITURE_SCALE}>
        <FloorLamp />
      </group>
      <group position={[-22, FLOOR_Y, 8]} scale={FURNITURE_SCALE}>
        <PottedPlant />
      </group>
    </group>
  );
}
