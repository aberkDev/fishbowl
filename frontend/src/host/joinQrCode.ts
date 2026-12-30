import QRCode from "qrcode";

/**
 * The URL a scanned host-screen QR code sends a phone to — the join
 * code pre-filled as a query param (see PlayView's own handling of it)
 * so scanning leaves nothing to type but a name.
 */
export function buildJoinUrl(origin: string, joinCode: string): string {
  return `${origin}/play?code=${encodeURIComponent(joinCode)}`;
}

/** A data: URL for a scannable QR code encoding buildJoinUrl's link — rendered straight into an <img src>, nothing server-side involved. */
export async function generateJoinQrDataUrl(origin: string, joinCode: string): Promise<string> {
  return QRCode.toDataURL(buildJoinUrl(origin, joinCode), { margin: 1, width: 220 });
}
