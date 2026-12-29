/**
 * Host authentication: "Sign in with Google" OIDC, validated directly
 * against Google's own JWKS — no intermediary IdP-as-a-service.
 *
 * Players never hit this; they join anonymously via room code (see
 * routes/rooms.ts). Only host-only endpoints (e.g. creating/ending a room)
 * require a verified Google ID token.
 *
 * GOOGLE_OAUTH_CLIENT_ID is a PLACEHOLDER until a real OAuth client is
 * created in Google Cloud Console — see backend/.env.example.
 */
import type { FastifyReply, FastifyRequest } from "fastify";
import { OAuth2Client } from "google-auth-library";

const client = new OAuth2Client(process.env.GOOGLE_OAUTH_CLIENT_ID);

export interface AuthenticatedHost {
  googleSub: string;
  email?: string;
  name?: string;
}

/**
 * Verifies the bearer ID token on the request against Google's JWKS.
 * Throws if missing/invalid. Fastify route handlers call this directly
 * (or it's wired as a preHandler) rather than trusting any gateway.
 */
export async function requireHostAuth(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedHost | undefined> {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    reply.code(401).send({ error: "missing bearer token" });
    return undefined;
  }

  const idToken = header.slice("Bearer ".length);
  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_OAUTH_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload?.sub) {
      reply.code(401).send({ error: "invalid token" });
      return undefined;
    }
    return { googleSub: payload.sub, email: payload.email, name: payload.name };
  } catch {
    reply.code(401).send({ error: "invalid token" });
    return undefined;
  }
}
