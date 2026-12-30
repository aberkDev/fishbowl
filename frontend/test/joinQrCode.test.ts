import { describe, expect, it, vi } from "vitest";

const toDataURL = vi.fn(async (text: string, _opts?: unknown) => `data:image/png;base64,FAKE(${text})`);

vi.mock("qrcode", () => ({
  default: { toDataURL: (text: string, opts: unknown) => toDataURL(text, opts) },
}));

import { buildJoinUrl, generateJoinQrDataUrl } from "../src/host/joinQrCode";

describe("joinQrCode", () => {
  it("builds a /play URL with the join code as a query param", () => {
    expect(buildJoinUrl("https://fishbowl.example", "ABCD")).toBe("https://fishbowl.example/play?code=ABCD");
  });

  it("URL-encodes the join code in case it's ever not plain alphanumeric", () => {
    expect(buildJoinUrl("https://fishbowl.example", "AB CD")).toBe("https://fishbowl.example/play?code=AB%20CD");
  });

  it("encodes the join URL (not just the bare code) into a QR data URL", async () => {
    const dataUrl = await generateJoinQrDataUrl("https://fishbowl.example", "ABCD");
    expect(toDataURL).toHaveBeenCalledWith("https://fishbowl.example/play?code=ABCD", expect.any(Object));
    expect(dataUrl).toContain("fishbowl.example/play?code=ABCD");
  });
});
