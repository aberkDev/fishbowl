import { describe, expect, it, afterEach, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildApp } from "../../src/app.js";

/**
 * Functional tier, same as hello.functional.test.ts: through the real
 * Fastify interface via inject(). This covers registerFrontend in
 * src/app.ts — the single-container setup where this backend serves the
 * built frontend itself (see the repo-root Dockerfile), with
 * FRONTEND_DIST_DIR pointed at a throwaway fixture directory instead of
 * a real frontend build.
 */
describe("serving the built frontend (single-container deploy)", () => {
  let publicDir: string;
  const originalEnv = process.env.FRONTEND_DIST_DIR;

  beforeEach(() => {
    publicDir = fs.mkdtempSync(path.join(os.tmpdir(), "fishbowl-public-"));
    fs.writeFileSync(path.join(publicDir, "index.html"), "<!doctype html><title>fishbowl</title>");
    fs.mkdirSync(path.join(publicDir, "assets"));
    fs.writeFileSync(path.join(publicDir, "assets", "app.js"), "console.log('fishbowl');");
    process.env.FRONTEND_DIST_DIR = publicDir;
  });

  afterEach(() => {
    process.env.FRONTEND_DIST_DIR = originalEnv;
    fs.rmSync(publicDir, { recursive: true, force: true });
  });

  it("serves a real static asset directly", async () => {
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/assets/app.js" });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("console.log");
    await app.close();
  });

  it("falls back to index.html for a client-side route the SPA owns", async () => {
    const app = await buildApp();
    for (const url of ["/", "/host", "/play"]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("<title>fishbowl</title>");
    }
    await app.close();
  });

  it("does not let the SPA fallback shadow the real API routes", async () => {
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/hello" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toHaveProperty("message");
    await app.close();
  });

  it("still returns a 404 for a genuinely unknown non-GET request", async () => {
    const app = await buildApp();
    const response = await app.inject({ method: "POST", url: "/this-route-does-not-exist" });
    expect(response.statusCode).toBe(404);
    await app.close();
  });

  it("registers nothing at all when FRONTEND_DIST_DIR doesn't exist (local dev's normal state)", async () => {
    process.env.FRONTEND_DIST_DIR = path.join(publicDir, "does-not-exist");
    const app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/" });
    expect(response.statusCode).toBe(404);
    await app.close();
  });
});
