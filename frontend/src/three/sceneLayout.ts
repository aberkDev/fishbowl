/**
 * Shared scene-layout constants used across more than one Three.js
 * component (kept in their own non-component file so Vite's react-refresh
 * lint rule doesn't warn about mixing constants into component files).
 */

// How far toward the camera (foreground) the table/rug/bowl centerpiece
// sits, off the room's own origin. LivingRoom positions the rug/table by
// this offset; FishbowlScene positions the bowl and swimming fish by the
// same offset so they stay sitting on the table; CameraIntro's close
// framing is calibrated relative to the bowl, so it uses this too.
export const CENTERPIECE_Z = 6;
