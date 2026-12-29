/**
 * A simple stylized living room: floor, back wall, rug, and furniture —
 * all procedural primitive geometry (boxes/cylinders), matching the
 * low-poly/flat-shaded look of the bowl and fish rather than mixing in
 * a realistic/textured style. No external model or HDRI fetch, same
 * self-contained approach as the rest of this scene.
 *
 * The side table's top surface is at TABLE_TOP_Y, which matches the
 * fishbowl's existing sand-base height (see Fishbowl.tsx) — the bowl
 * itself isn't repositioned, this table is built to meet it exactly.
 */
const TABLE_TOP_Y = -1.45;

const FLOOR_Y = -2.85;
const WOOD = "#8a6342";
const WOOD_DARK = "#6b4a30";

function SideTable(): JSX.Element {
  const legHeight = TABLE_TOP_Y - FLOOR_Y - 0.06;
  const legY = FLOOR_Y + legHeight / 2;
  const legOffsets: Array<[number, number]> = [
    [0.85, 0.85],
    [0.85, -0.85],
    [-0.85, 0.85],
    [-0.85, -0.85],
  ];
  return (
    <group>
      <mesh position={[0, TABLE_TOP_Y - 0.03, 0]}>
        <cylinderGeometry args={[1.3, 1.3, 0.06, 32]} />
        <meshStandardMaterial color={WOOD} roughness={0.5} />
      </mesh>
      {legOffsets.map(([x, z]) => (
        <mesh key={`${x}-${z}`} position={[x, legY, z]}>
          <cylinderGeometry args={[0.06, 0.06, legHeight, 12]} />
          <meshStandardMaterial color={WOOD_DARK} roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}

function Sofa({ position }: { position: [number, number, number] }): JSX.Element {
  const fabric = "#5b7a8c";
  const fabricDark = "#466070";
  return (
    <group position={position}>
      {/* base cushion */}
      <mesh position={[0, FLOOR_Y + 0.35, 0]}>
        <boxGeometry args={[2.6, 0.7, 1]} />
        <meshStandardMaterial color={fabric} roughness={0.9} />
      </mesh>
      {/* backrest */}
      <mesh position={[0, FLOOR_Y + 1.05, -0.4]}>
        <boxGeometry args={[2.6, 0.8, 0.3]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} />
      </mesh>
      {/* arms */}
      <mesh position={[-1.4, FLOOR_Y + 0.75, 0]}>
        <boxGeometry args={[0.3, 0.6, 1]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} />
      </mesh>
      <mesh position={[1.4, FLOOR_Y + 0.75, 0]}>
        <boxGeometry args={[0.3, 0.6, 1]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} />
      </mesh>
    </group>
  );
}

function ArmChair({ position, rotationY = 0 }: { position: [number, number, number]; rotationY?: number }): JSX.Element {
  const fabric = "#b4663f";
  const fabricDark = "#8f4f30";
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh position={[0, FLOOR_Y + 0.3, 0]}>
        <boxGeometry args={[1, 0.6, 0.9]} />
        <meshStandardMaterial color={fabric} roughness={0.9} />
      </mesh>
      <mesh position={[0, FLOOR_Y + 0.95, -0.35]}>
        <boxGeometry args={[1, 0.7, 0.25]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} />
      </mesh>
      <mesh position={[-0.5, FLOOR_Y + 0.65, 0]}>
        <boxGeometry args={[0.2, 0.5, 0.9]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} />
      </mesh>
      <mesh position={[0.5, FLOOR_Y + 0.65, 0]}>
        <boxGeometry args={[0.2, 0.5, 0.9]} />
        <meshStandardMaterial color={fabricDark} roughness={0.9} />
      </mesh>
    </group>
  );
}

function FloorLamp({ position }: { position: [number, number, number] }): JSX.Element {
  return (
    <group position={position}>
      <mesh position={[0, FLOOR_Y + 0.02, 0]}>
        <cylinderGeometry args={[0.22, 0.22, 0.04, 24]} />
        <meshStandardMaterial color="#2b2b2b" roughness={0.5} metalness={0.3} />
      </mesh>
      <mesh position={[0, FLOOR_Y + 0.9, 0]}>
        <cylinderGeometry args={[0.03, 0.03, 1.8, 12]} />
        <meshStandardMaterial color="#2b2b2b" roughness={0.5} metalness={0.3} />
      </mesh>
      <mesh position={[0, FLOOR_Y + 2.05, 0]}>
        <cylinderGeometry args={[0.3, 0.42, 0.5, 24, 1, true]} />
        <meshStandardMaterial color="#f0dfb8" roughness={0.8} side={2} />
      </mesh>
      <pointLight position={[0, FLOOR_Y + 1.9, 0]} intensity={1.2} color="#ffdca0" distance={5} />
    </group>
  );
}

function PottedPlant({ position }: { position: [number, number, number] }): JSX.Element {
  return (
    <group position={position}>
      <mesh position={[0, FLOOR_Y + 0.25, 0]}>
        <cylinderGeometry args={[0.28, 0.22, 0.5, 16]} />
        <meshStandardMaterial color="#b05b3b" roughness={0.9} />
      </mesh>
      <mesh position={[0, FLOOR_Y + 0.75, 0]}>
        <sphereGeometry args={[0.4, 16, 16]} />
        <meshStandardMaterial color="#3f7a4a" roughness={0.8} />
      </mesh>
      <mesh position={[0.15, FLOOR_Y + 1.1, 0.1]}>
        <sphereGeometry args={[0.28, 16, 16]} />
        <meshStandardMaterial color="#4a8c56" roughness={0.8} />
      </mesh>
    </group>
  );
}

export function LivingRoom(): JSX.Element {
  return (
    <group>
      {/* Floor */}
      <mesh position={[0, FLOOR_Y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[18, 14]} />
        <meshStandardMaterial color="#c9a876" roughness={0.9} />
      </mesh>

      {/* Back wall */}
      <mesh position={[0, FLOOR_Y + 3.5, -4.2]}>
        <planeGeometry args={[18, 7]} />
        <meshStandardMaterial color="#d7c9a3" roughness={1} />
      </mesh>

      {/* Rug under the side table */}
      <mesh position={[0, FLOOR_Y + 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[2.3, 48]} />
        <meshStandardMaterial color="#9c3f3f" roughness={1} />
      </mesh>

      <SideTable />
      <Sofa position={[-3.4, 0, -1.6]} />
      <ArmChair position={[3, 0, -0.6]} rotationY={-Math.PI / 5} />
      <FloorLamp position={[3.6, 0, -2.6]} />
      <PottedPlant position={[-3.2, 0, 1.6]} />
    </group>
  );
}
