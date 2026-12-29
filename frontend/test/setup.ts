import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// vitest's `globals` option is off (we import afterEach/describe/it
// explicitly everywhere), so @testing-library/react's own automatic
// cleanup registration — which only fires when it detects a *global*
// afterEach — never kicks in on its own. Without this, any test file
// with more than one render() call leaks DOM between tests.
afterEach(() => {
  cleanup();
});
