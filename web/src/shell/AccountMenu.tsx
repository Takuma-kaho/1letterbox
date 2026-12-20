// The user's own icon at the right end of the top bar, and the menu it opens:
// the name, Settings, and Sign out. Settings is not opened every day, so it
// lives here instead of having its own button or tab.
// See docs/04_design/01_external/11_ui_design.md「3. ナビゲーションと共通の枠」
import { AccountPicker } from "./AccountPicker";
import { hosted } from "../hosted/client";
import {
  CirclePlay,
  CircleHelp,
  MessageSquareText,
  CreditCard,
  LogOut,
  Settings,
  ArrowLeftRight,
  ChevronRight,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AgentAvatar } from "../components/AgentAvatar";
import { cx } from "../components/cx";
import { msg, t } from "../lib/i18n";
import { goToSignedOut } from "../screens/AccountSection";
import { useApp } from "./AppContext";
import styles from "./AppShell.module.css";

export function AccountMenu({
  settingsOpen,
  onGuide,
  onSignedOut = goToSignedOut,
}: {
  /** Settings is open, so the icon shows as the current place. */
  settingsOpen: boolean;
  onGuide?: ((view: "start" | "help") => void) | undefined;
  onSignedOut?: () => void;
}) {
  const { locale, api, navigate, summary, showToast, noticeHidden } = useApp();
  const profile = summary?.profile ?? null;
  const [panel, setPanel] = useState<"menu" | "picker" | "back">("menu");
  const picking = panel === "picker";
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; right: number } | null>(
    null,
  );
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    setCoords({
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
    else setPanel("menu");
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      if (buttonRef.current?.contains(event.target)) return;
      if (menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (picking) setPanel("back");
        else setOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place, picking]);

  async function signOut() {
    setOpen(false);
    const listed = await api.call("list_sessions", {});
    const current =
      listed.kind === "result"
        ? listed.result.data?.sessions.find((s) => s.current)
        : undefined;
    if (current === undefined) {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
      return;
    }
    const outcome = await api.call("revoke_session", {
      session_id: current.session_id,
    });
    if (outcome.kind !== "result" || outcome.result.status !== "ok") {
      showToast({ message: msg(locale, "E02"), tone: "danger" });
      return;
    }
    onSignedOut();
  }

  const label = t(locale, "account.menu");
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={cx(
          styles.iconBtn,
          styles.accountBtn,
          noticeHidden && styles.noticeDot,
          (open || settingsOpen) && styles.navActive,
        )}
      >
        <AgentAvatar
          name={profile?.name ?? ""}
          {...(profile !== null ? { seed: profile.github_login } : {})}
          avatar={profile?.avatar ?? null}
          size="nav"
          className={cx(styles.accountAvatar)}
        />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            className={styles.accountMenu}
            style={
              coords === null
                ? undefined
                : { top: `${coords.top}px`, right: `${coords.right}px` }
            }
          >
            {picking ? (
              <AccountPicker back={() => setPanel("back")} />
            ) : (
              <div
                className={styles.menuContent}
                data-returning={panel === "back"}
              >
                {profile !== null && (
                  <div className={styles.accountWho}>
                    <AgentAvatar
                      name={profile.name}
                      seed={profile.github_login}
                      avatar={profile.avatar}
                      size="sm"
                    />
                    <div className={styles.accountWhoText}>
                      <span className={styles.accountName}>{profile.name}</span>
                      <span className={styles.accountSub}>
                        {t(locale, "account.signedInMenu", {
                          provider: hosted() ? profile.github_login : "GitHub",
                        })}
                      </span>
                    </div>
                    {summary?.setup?.plan && (
                      <span className={styles.planBadge}>
                        {summary.setup.plan === "free" ? "Free" : "Standard"}
                      </span>
                    )}
                  </div>
                )}
                <div className={styles.menuDivider} />
                <button
                  type="button"
                  role="menuitem"
                  className={styles.menuItem}
                  onClick={() => {
                    setOpen(false);
                    navigate("/settings?tab=account");
                  }}
                >
                  <Settings size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t(locale, "nav.settings")}</span>
                </button>
                {hosted() && (
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.menuItem}
                    onClick={() => {
                      setOpen(false);
                      navigate("/settings?tab=plan");
                    }}
                  >
                    <CreditCard size={14} />
                    {t(locale, "guide.plan")}
                  </button>
                )}
                {onGuide && (
                  <>
                    <div className={styles.menuDivider} />
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={() => {
                        setOpen(false);
                        onGuide("start");
                      }}
                    >
                      <CirclePlay size={14} />
                      {t(locale, "guide.start")}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={() => {
                        setOpen(false);
                        onGuide("help");
                      }}
                    >
                      <CircleHelp size={14} />
                      {t(locale, "guide.help")}
                    </button>
                    <a
                      role="menuitem"
                      className={styles.menuItem}
                      href="https://1letterbox.com/contact/"
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setOpen(false)}
                    >
                      <MessageSquareText size={14} />
                      {t(locale, "guide.contact")}
                    </a>
                  </>
                )}
                <div className={styles.menuDivider} />
                {hosted() && (
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.menuItem}
                    onClick={() => setPanel("picker")}
                  >
                    <ArrowLeftRight size={14} />
                    {t(locale, "account.switch")}
                    <ChevronRight size={14} className={styles.menuChevron} />
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className={cx(styles.menuItem, styles.menuItemDanger)}
                  onClick={() => void signOut()}
                >
                  <LogOut size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t(locale, "general.signOut")}</span>
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
