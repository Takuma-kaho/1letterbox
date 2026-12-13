// Lightweight History API router matching the URL paths in 04_screen_detail.md.
// See docs/04_design/02_internal/04_screen_detail.md「2-1. 画面の道（URL）」
import { useCallback, useEffect, useState } from "react";
import type { MailScreenTab } from "../../../src/shared/screen-api";

export type AppRoute =
  | { screen: "home"; approvalId?: string; agentId?: string; agentTab?: string }
  | { screen: "mail"; tab?: MailScreenTab; mailId?: string; addressId?: string }
  | { screen: "settings"; tab?: string; agentId?: string }
  | { screen: "dev_catalog" };

function parseMailTab(value: string | null): MailScreenTab | undefined {
  if (
    value === "inbox" ||
    value === "sent" ||
    value === "action" ||
    value === "all" ||
    value === "quarantine" ||
    value === "trash"
  ) {
    return value;
  }
  return undefined;
}

export function parseRoute(pathname: string, search: string): AppRoute {
  const params = new URLSearchParams(search);
  if (import.meta.env.DEV && pathname === "/_dev/components") {
    return { screen: "dev_catalog" };
  }
  const approvalMatch = /^\/approvals\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (approvalMatch?.[1] !== undefined) {
    return { screen: "home", approvalId: approvalMatch[1] };
  }
  if (pathname === "/approvals") {
    return { screen: "home", approvalId: "" };
  }
  const agentMatch = /^\/agents\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (agentMatch?.[1] !== undefined) {
    const tab = params.get("tab");
    return tab === null
      ? { screen: "home", agentId: agentMatch[1] }
      : { screen: "home", agentId: agentMatch[1], agentTab: tab };
  }
  const quarantineMatch = /^\/quarantine(?:\/([A-Za-z0-9_-]+))?$/.exec(
    pathname,
  );
  if (quarantineMatch !== null) {
    return quarantineMatch[1] === undefined
      ? { screen: "mail", tab: "quarantine" }
      : { screen: "mail", tab: "quarantine", mailId: quarantineMatch[1] };
  }
  const mailMatch = /^\/mail(?:\/([A-Za-z0-9_-]+))?$/.exec(pathname);
  if (mailMatch !== null) {
    const tab = parseMailTab(params.get("tab"));
    const addressId = params.get("address") ?? undefined;
    return {
      screen: "mail",
      ...(tab !== undefined ? { tab } : {}),
      ...(mailMatch[1] !== undefined ? { mailId: mailMatch[1] } : {}),
      ...(addressId !== undefined ? { addressId } : {}),
    };
  }
  if (pathname === "/connections")
    return { screen: "settings", tab: "connections" };
  if (pathname === "/notifications")
    return { screen: "settings", tab: "notifications" };
  if (pathname === "/logs") {
    const agentId = params.get("agent") ?? undefined;
    return {
      screen: "settings",
      tab: "activity",
      ...(agentId !== undefined ? { agentId } : {}),
    };
  }
  if (pathname === "/settings") {
    const tab = params.get("tab") ?? undefined;
    const agentId = params.get("agent") ?? undefined;
    return {
      screen: "settings",
      ...(tab !== undefined ? { tab } : {}),
      ...(agentId !== undefined ? { agentId } : {}),
    };
  }
  return { screen: "home" };
}

export function useRouter() {
  const [route, setRoute] = useState<AppRoute>(() =>
    parseRoute(window.location.pathname, window.location.search),
  );

  useEffect(() => {
    const onPop = () =>
      setRoute(parseRoute(window.location.pathname, window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((to: string) => {
    window.history.pushState(null, "", to);
    const url = new URL(to, window.location.origin);
    setRoute(parseRoute(url.pathname, url.search));
  }, []);

  return { route, navigate };
}
