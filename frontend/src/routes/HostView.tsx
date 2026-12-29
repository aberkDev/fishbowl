import { useState } from "react";
import { GoogleOAuthProvider, GoogleLogin, type CredentialResponse } from "@react-oauth/google";
import { createRoom } from "../api/client";
import styles from "./HostView.module.css";

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "";

/**
 * The TV host view (`/host`). At walking-skeleton stage this proves the
 * Google OIDC+PKCE sign-in round-trips a real ID token to the backend's
 * host-only endpoint, which validates it and returns NOT_IMPLEMENTED
 * (501) rather than unauthenticated (401) — i.e. auth works end to end
 * even before game logic exists.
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
      <main className={styles.container}>
        <h1>fishbowl — host</h1>
        <GoogleLogin onSuccess={onLogin} onError={() => setResult("Google sign-in failed")} />
        {result && <p className={styles.result} data-testid="host-result">{result}</p>}
      </main>
    </GoogleOAuthProvider>
  );
}
