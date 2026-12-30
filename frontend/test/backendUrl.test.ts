import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultHttpBaseUrl, defaultWsBaseUrl } from "../src/lib/backendUrl";

describe("backendUrl defaults", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to the page's own hostname on the backend's fixed port, not a hardcoded localhost", () => {
    vi.stubGlobal("location", { ...window.location, hostname: "192.168.1.42" });
    expect(defaultHttpBaseUrl()).toBe("http://192.168.1.42:3000");
    expect(defaultWsBaseUrl()).toBe("ws://192.168.1.42:3000");
  });

  it("still resolves to localhost when the page itself was loaded from localhost", () => {
    vi.stubGlobal("location", { ...window.location, hostname: "localhost" });
    expect(defaultHttpBaseUrl()).toBe("http://localhost:3000");
    expect(defaultWsBaseUrl()).toBe("ws://localhost:3000");
  });
});
