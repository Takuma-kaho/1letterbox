// S09 History, the "History" section of Settings: who did what and when,
// newest first, 50 at a time, filtered by agent, action and period. No mail
// content or codes are in the record.
// See docs/04_design/02_internal/04_screen_detail.md「3-11. S09 記録（S07 設定の「履歴」タブ）」 and
// docs/04_design/01_external/01_screen_layout.md「S07 設定（S06 メール連携・S08 通知・S09 履歴を統合）」
import { useCallback, useEffect, useState } from "react";
import { systemClock } from "../../../src/shared/clock";
import { AUDIT_ACTIONS, type AuditAction } from "../../../src/shared/codes";
import { AgentId } from "../../../src/shared/ids";
import type {
  ScreenInput,
  ScreenLogItem,
} from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Select } from "../components/Select";
import { Table } from "../components/Table";
import { codeLabel, codeLabelOr, msg, t, type Locale } from "../lib/i18n";
import { formatDateTime } from "../lib/time";
import { useApp } from "../shell/AppContext";
import styles from "./ActivitySection.module.css";

/** Rows per page (screen detail 3-11). */
export const LOGS_PAGE_SIZE = 50;

const HOUR_MS = 60 * 60_000;
/** The period filter: how far back from now. */
export const PERIODS = {
  all: null,
  day: 24 * HOUR_MS,
  week: 7 * 24 * HOUR_MS,
  month: 30 * 24 * HOUR_MS,
} as const;
type Period = keyof typeof PERIODS;

function isPeriod(value: string): value is Period {
  return value in PERIODS;
}

function isAction(value: string): value is AuditAction {
  return AUDIT_ACTIONS.some((a) => a === value);
}

/** Who did it: the agent's name, or you, or automatic. */
function whoOf(locale: Locale, log: ScreenLogItem): string {
  if (log.actor === "agent")
    return log.agent_name ?? codeLabel(locale, "actor", "agent");
  return codeLabel(locale, "actor", log.actor);
}

/** What it was about: the agent, when someone else acted on it. */
function targetOf(log: ScreenLogItem): string {
  return log.actor !== "agent" && log.agent_name !== null
    ? log.agent_name
    : "—";
}

function whatOf(locale: Locale, log: ScreenLogItem): string {
  const action = codeLabel(locale, "audit_action", log.action);
  return log.operation === null ? action : `${action}（${log.operation}）`;
}

export function ActivitySection({
  initialAgentId,
}: {
  initialAgentId?: string | undefined;
} = {}) {
  const { locale, api, summary } = useApp();
  const [agentFilter, setAgentFilter] = useState(initialAgentId ?? "");
  const [actionFilter, setActionFilter] = useState("");
  const [period, setPeriod] = useState<Period>("all");

  useEffect(() => {
    if (initialAgentId !== undefined) {
      setAgentFilter(initialAgentId);
    }
  }, [initialAgentId]);
  const [logs, setLogs] = useState<ScreenLogItem[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const buildInput = useCallback(
    (cursor?: string): ScreenInput<"list_logs"> => {
      const agent = AgentId.safeParse(agentFilter);
      const back = PERIODS[period];
      return {
        limit: LOGS_PAGE_SIZE,
        ...(agent.success ? { agent_id: agent.data } : {}),
        ...(isAction(actionFilter) ? { action: actionFilter } : {}),
        ...(back === null
          ? {}
          : { since: new Date(systemClock.now() - back).toISOString() }),
        ...(cursor === undefined ? {} : { cursor }),
      };
    },
    [agentFilter, actionFilter, period],
  );

  useEffect(() => {
    let cancelled = false;
    void api.call("list_logs", buildInput()).then((res) => {
      if (cancelled) return;
      if (res.kind !== "result" || res.result.data === undefined) {
        setLoadError(true);
        return;
      }
      setLoadError(false);
      setLogs(res.result.data.logs);
      setNextCursor(res.result.data.next_cursor);
    });
    return () => {
      cancelled = true;
    };
  }, [api, buildInput]);

  async function handleLoadMore() {
    if (nextCursor === null || loadingMore) return;
    setLoadingMore(true);
    const res = await api.call("list_logs", buildInput(nextCursor));
    setLoadingMore(false);
    if (res.kind !== "result" || res.result.data === undefined) {
      setLoadError(true);
      return;
    }
    const { logs: page, next_cursor: next } = res.result.data;
    setLogs((prev) => {
      const seen = new Set((prev ?? []).map((l) => l.log_id));
      return [...(prev ?? []), ...page.filter((l) => !seen.has(l.log_id))];
    });
    setNextCursor(next);
  }

  const agents = summary?.agents ?? [];
  const columns = [
    { key: "at", label: t(locale, "activity.column.at") },
    { key: "who", label: t(locale, "activity.column.who") },
    { key: "what", label: t(locale, "activity.column.what") },
    { key: "result", label: t(locale, "activity.column.result") },
    { key: "target", label: t(locale, "activity.column.target") },
  ];

  return (
    <section className={styles.section}>
      <div className={styles.filters}>
        <Select
          ariaLabel={t(locale, "activity.filterAgent")}
          value={agentFilter}
          options={[
            {
              value: "",
              label: `${t(locale, "activity.filterAgent")}: ${t(locale, "common.all")}`,
            },
            ...agents.map((a) => ({ value: a.agent_id, label: a.name })),
          ]}
          onChange={setAgentFilter}
        />
        <Select
          ariaLabel={t(locale, "activity.filterAction")}
          value={actionFilter}
          options={[
            {
              value: "",
              label: `${t(locale, "activity.filterAction")}: ${t(locale, "common.all")}`,
            },
            ...AUDIT_ACTIONS.map((a) => ({
              value: a,
              label: codeLabel(locale, "audit_action", a),
            })),
          ]}
          onChange={setActionFilter}
        />
        <Select
          ariaLabel={t(locale, "activity.filterPeriod")}
          value={period}
          options={Object.keys(PERIODS).map((p) => ({
            value: p,
            label: t(locale, `activity.period.${p}`),
          }))}
          onChange={(value) => {
            if (isPeriod(value)) setPeriod(value);
          }}
        />
      </div>
      {loadError && <ErrorMessage message={msg(locale, "E02")} />}
      {logs !== null && logs.length === 0 ? (
        <EmptyState title={t(locale, "activity.empty")} />
      ) : (
        logs !== null && (
          <Table
            columns={columns}
            rows={logs}
            rowKey={(log) => log.log_id}
            renderCell={(log, key) => {
              switch (key) {
                case "at":
                  return formatDateTime(log.at);
                case "who":
                  return whoOf(locale, log);
                case "what":
                  return whatOf(locale, log);
                case "result":
                  return codeLabelOr(locale, "log_result", log.result);
                default:
                  return targetOf(log);
              }
            }}
          />
        )
      )}
      {nextCursor !== null && (
        <div className={styles.loadMore}>
          <Button
            variant="secondary"
            size="sm"
            isLoading={loadingMore}
            onClick={() => void handleLoadMore()}
          >
            {t(locale, "activity.loadMore")}
          </Button>
        </div>
      )}
    </section>
  );
}
