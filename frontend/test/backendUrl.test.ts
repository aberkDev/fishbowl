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

  it("in a production build, uses the page's own origin instead of the dev-only fixed port, since the backend serves this frontend itself there", () => {
    const original = import.meta.env.DEV;
    import.meta.env.DEV = false;
    try {
      vi.stubGlobal("location", {
        ...window.location,
        origin: "https://fishbowl.example.com",
        host: "fishbowl.example.com",
        protocol: "https:",
      });
      expect(defaultHttpBaseUrl()).toBe("https://fishbowl.example.com");
      expect(defaultWsBaseUrl()).toBe("wss://fishbowl.example.com");
    } finally {
      import.meta.env.DEV = original;
    }
  });

  it("in a production build over plain http, the WebSocket URL stays ws:// (not wss://)", () => {
    const original = import.meta.env.DEV;
    import.meta.env.DEV = false;
    try {
      vi.stubGlobal("location", {
        ...window.location,
        host: "192.168.1.42:8080",
        protocol: "http:",
      });
      expect(defaultWsBaseUrl()).toBe("ws://192.168.1.42:8080");
    } finally {
      import.meta.env.DEV = original;
    }
  });
});
