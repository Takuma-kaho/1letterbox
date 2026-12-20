// Cookies for the screen. `__Host-` keeps them to this site, over HTTPS, for
// every path. They are not readable by scripts. SameSite=Lax lets the login
// cookie come with the redirect back from GitHub, and calls that change
// anything are checked by origin as well.

export const SESSION_COOKIE = "__Host-session";
export const ACTIVE = "__Host-active";
export const TRUST = "__Host-device";
export function slotName(slot: string) {
  return "__Host-box-" + slot;
}
export function activeName(request: Request, name = SESSION_COOKIE) {
  const slot = cookieValue(request, ACTIVE);
  if (!slot || !/^[a-f0-9]{32}$/.test(slot)) return name;
  return name === TRUST ? TRUST + "-" + slot : slotName(slot);
}
export const LOGIN_STATE_COOKIE = "__Host-login";
export const GOOGLE_STATE_COOKIE = "__Host-google";

export function setCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
): string {
  return `${name}=${value}; Max-Age=${maxAgeSeconds}; Path=/; Secure; HttpOnly; SameSite=Lax`;
}

export function clearCookie(name: string): string {
  return setCookie(name, "", 0);
}

/** The value of one cookie, or null. */
export function cookieValue(request: Request, name: string): string | null {
  if (name === SESSION_COOKIE || name === TRUST)
    name = activeName(request, name);
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/**
 * A path in this app to go back to after login, or "/". Only plain paths
 * are kept, so a link cannot send the user to another site after login.
 */
export function safeReturnPath(value: string | null): string {
  if (
    value === null ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  )
    return "/";
  return value;
}
