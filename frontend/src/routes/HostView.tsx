import { Suspense, lazy, useState } from "react";
import { Link } from "react-router-dom";
import { GoogleOAuthProvider, GoogleLogin, type CredentialResponse } from "@react-oauth/google";
import { createRoom } from "../api/client";
import styles from "./HostView.module.css";

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "";

// Three.js + drei is ~1MB of the bundle — code-split it so /play never
// pays for it, and so this component's own logic stays unit-testable
// without a real WebGL context (see test/HostView.functional.test.tsx).
const FishbowlScene = lazy(() =>
  import("../three/FishbowlScene").then((m) => ({ default: m.FishbowlScene })),
);

/**
 * The TV host view (`/host`) — the "main screen" everyone in the room
 * looks at. Fullscreen fishbowl animation as a waiting-room backdrop;
 * the actual host controls (sign-in, room state) sit on top of it.
 *
 * At walking-skeleton stage this proves the Google OIDC+PKCE sign-in
 * round-trips a real ID token to the backend's host-only endpoint, which
 * validates it and returns NOT_IMPLEMENTED (501) rather than
 * unauthenticated (401) — i.e. auth works end to end even before game
 * logic exists.
 */
export function HostView(): JSX.Element {
  const [result, setResult] = useState<string | null>(null);

  async function onLogin(credential: CredentialResponse): Promise<void> {
    if (!credential.credential) return;
    const { status, body } = await createRoom(credential.credential, "Host");
    setResult(`POST /rooms -> ${status}: ${JSON.stringify(body)}`);
  }

  return (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <Suspense fallback={null}>
        <FishbowlScene />
      </Suspense>
      <main className={styles.container}>
        <h1 className={styles.title}>fishbowl — host</h1>
        <GoogleLogin onSuccess={onLogin} onError={() => setResult("Google sign-in failed")} />
        {result && (
          <p className={styles.result} data-testid="host-result">
            {result}
          </p>
        )}
      </main>
      <Link to="/play" className={styles.switchLink}>
        Joining from this device instead? Switch to player view
      </Link>
    </GoogleOAuthProvider>
  );
}
