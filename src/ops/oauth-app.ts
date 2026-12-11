// Which app an OAuth client is. The consent page puts the agents of the same
// app first, and the agent's detail shows the app's name. Nothing here is
// trusted for access: it only orders a list the user picks from.
// The key is, in this order:
//   1. the domain of a client ID that is a URL (a client ID metadata
//      document), which every user of that app shares and only the app's
//      owner controls;
//   2. the one place the client's redirect URIs go to: a web host, unless it
//      is this device, where different apps listen alike, or a native app's
//      own URI scheme with what follows it (`com.example.app://oauth`);
//   3. the name the client gave.
// See docs/04_design/02_internal/02_external_interface.md「3-1. つなぎ方」

/** The app of an OAuth client. */
export type OAuthApp = { app_name: string; app_key: string };

/** What the OAuth library knows about a client. */
export type OAuthClientInfo = {
  clientName?: string | undefined;
  redirectUris: readonly string[];
};

/** The app of a client, from its ID and what it registered. */
export function oauthAppOf(
  clientId: string,
  client: OAuthClientInfo | null,
): OAuthApp {
  const name = client?.clientName?.trim() || clientId;
  const domain = urlClientDomain(clientId);
  if (domain !== null) return { app_name: name, app_key: `host:${domain}` };
  const hosts = new Set(
    (client?.redirectUris ?? [])
      .map(redirectHostOf)
      .filter((host) => !isLoopbackHost(host)),
  );
  const [host] = hosts;
  if (hosts.size === 1 && host !== undefined)
    return { app_name: name, app_key: `host:${host}` };
  return { app_name: name, app_key: `name:${name}` };
}

/** The domain of a client ID that is an HTTPS URL, or null. */
function urlClientDomain(clientId: string): string | null {
  if (!clientId.startsWith("https://")) return null;
  try {
    return new URL(clientId).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Where a redirect URI goes: the host of a web address, or for a native
 * app's private-use URI, its scheme and host (`com.example.app://oauth`,
 * `com.example.app:`). The scheme names the app; the host alone does not,
 * as many apps use the same one.
 */
function redirectHostOf(uri: string): string {
  try {
    const url = new URL(uri);
    if (url.protocol === "https:" || url.protocol === "http:")
      return url.hostname.toLowerCase();
    return `${url.protocol}${url.host === "" ? "" : `//${url.host}`}`.toLowerCase();
  } catch {
    return uri;
  }
}

/** localhost, 127.0.0.0/8 or ::1: an app on this device. */
function isLoopbackHost(host: string): boolean {
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "[::1]" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}
