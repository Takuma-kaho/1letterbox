// PKCE (RFC 7636) for the sign-ins that leave the app: the challenge sent
// out is the SHA-256 of a verifier kept in a cookie until the callback.

/** The S256 challenge of a verifier, in base64url without padding. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  return btoa(String.fromCharCode(...digest))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
