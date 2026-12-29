import { useEffect } from "react";
import { Link } from "react-router-dom";
import { fetchHello } from "../api/client";
import { useFishbowlStore } from "../state/store";
import styles from "./PlayView.module.css";

/**
 * The player's phone view (`/play`). At walking-skeleton stage this just
 * proves the REST round-trip and flag-gated greeting render end to end.
 */
export function PlayView(): JSX.Element {
  const { helloMessage, setHelloMessage } = useFishbowlStore();

  useEffect(() => {
    fetchHello()
      .then((res) => setHelloMessage(res.message))
      .catch((err) => setHelloMessage(`Could not reach backend: ${String(err)}`));
  }, [setHelloMessage]);

  return (
    <main className={styles.container}>
      <h1>fishbowl</h1>
      <p data-testid="hello-message">{helloMessage ?? "Loading..."}</p>
      <Link to="/host" className={styles.switchLink}>
        Hosting on this screen instead? Switch to host view
      </Link>
    </main>
  );
}
