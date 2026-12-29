import { Suspense, lazy } from "react";
import { Link } from "react-router-dom";
import styles from "./HomeView.module.css";

// Three.js + drei is ~1MB of the bundle — code-split it so visiting
// /host or /play directly never pays for it.
const FishbowlScene = lazy(() =>
  import("../three/FishbowlScene").then((m) => ({ default: m.FishbowlScene })),
);

/**
 * The app's main/landing screen. Three.js hero visual (Wubby swimming in
 * a fishbowl), then the two real entry points: hosting on the TV, or
 * joining as a player.
 */
export function HomeView(): JSX.Element {
  return (
    <main className={styles.container}>
      <div className={styles.canvasWrap}>
        <Suspense fallback={null}>
          <FishbowlScene />
        </Suspense>
      </div>
      <h1 className={styles.title}>fishbowl</h1>
      <p className={styles.subtitle}>Party games for the whole room.</p>
      <nav className={styles.actions}>
        <Link to="/host">Host on TV</Link>
        <Link to="/play">Join on phone</Link>
      </nav>
    </main>
  );
}
