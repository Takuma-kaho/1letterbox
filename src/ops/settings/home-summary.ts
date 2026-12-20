import { planHold } from "../../store/plan-pauses";
// get_home_summary: everything the Home screen (S10) shows at once: pending
// approvals, quarantined mail count, warnings (W01 no notification target,
// W02 forwarding not arriving, W05 suspended agents, W08 sending cut off,
// W10 received mail that could not be processed),
// and agent cards.
// See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
import {
  DEFAULT_RETENTION_DAYS,
  FORWARD_SILENT_MS,
  MAIL_FAILED_WARN_MS,
} from "../../shared/config";
import { pickLocale } from "../../shared/i18n";
import { APP_VERSION, isNewerVersion } from "../../shared/version";
import {
  SCREEN_API,
  type HomeWarning,
  type ParsedScreenInput,
  type ScreenOutput,
} from "../../shared/screen-api";
import { toIso } from "../../shared/time";
import {
  countOwnedAddresses,
  listAddressesForAgent,
} from "../../store/addresses";
import { credentialMethodOf } from "../../store/agent-credentials";
import { listAgents } from "../../store/agents";
import {
  countAuditLogsSince,
  listAuditLogsByAgent,
} from "../../store/audit-logs";
import {
  countPendingApprovalsByAgent,
  listPendingApprovals,
} from "../../store/approval-requests";
import { getLatestRelease, getUpdateKey } from "../../store/app-state";
import type { Db } from "../../store/db";
import { listMailConnections } from "../../store/mail-connections";
import { countQuarantinedMails } from "../../store/mails";
import { countNotificationTargets } from "../../store/notification-targets";
import { getUser } from "../../store/users";
import { screenProfileOf } from "./profile";
import { screenApproval } from "../approvals/list-approvals";
import { screenAgentAvatarOf } from "../agents/manage-agents";
import type { OperationDefinition } from "../core/operation";
import { UPDATE_KEY_WARNING_MS } from "./update";

const DAY_MS = 24 * 60 * 60 * 1000;

type Input = ParsedScreenInput<"get_home_summary">;
type Output = ScreenOutput<"get_home_summary">;

/** W02 and W08 for each connected personal mail, decided now. */
function connectionWarnings(db: Db, now: number): HomeWarning[] {
  const warnings: HomeWarning[] = [];
  for (const c of listMailConnections(db)) {
    if (c.status !== "connected") continue;
    if (
      c.last_received_at !== null &&
      now - c.last_received_at > FORWARD_SILENT_MS
    )
      warnings.push({
        id: "W02",
        address_id: c.address_id,
        address: c.address,
        mail_service: c.mail_service,
      });
    if (c.send_status === "expired")
      warnings.push({
        id: "W08",
        address_id: c.address_id,
        address: c.address,
      });
  }
  return warnings;
}

/** W10 when a received mail could not be processed lately. */
function failedMailWarnings(db: Db, now: number): HomeWarning[] {
  const count = countAuditLogsSince(
    db,
    "mail_failed",
    now - MAIL_FAILED_WARN_MS,
  );
  return count > 0 ? [{ id: "W10", count }] : [];
}

/** W11 when the GitHub key for updates stops working within 30 days. */
function updateKeyWarnings(db: Db, now: number): HomeWarning[] {
  const expiresAt = getUpdateKey(db)?.expires_at ?? null;
  if (expiresAt === null || expiresAt - now > UPDATE_KEY_WARNING_MS) return [];
  return [
    { id: "W11", days: Math.max(0, Math.ceil((expiresAt - now) / DAY_MS)) },
  ];
}

export const getHomeSummary: OperationDefinition<Input, Output> = {
  name: "get_home_summary",
  actors: ["user"],
  input: SCREEN_API.get_home_summary.input,
  writes: false,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    const pending = listPendingApprovals(ctx.db, ctx.now);
    const agents = listAgents(ctx.db);
    const user = getUser(ctx.db);
    const latestRelease = getLatestRelease(ctx.db);
    const updateAvailable =
      latestRelease !== null &&
      isNewerVersion(latestRelease.version, APP_VERSION)
        ? {
            latest_version: latestRelease.version,
            release_url: latestRelease.url,
          }
        : null;
    return {
      status: "ok",
      data: {
        pending_approval_count: pending.length,
        quarantined_count: countQuarantinedMails(ctx.db),
        warnings: [
          ...(countNotificationTargets(ctx.db) === 0
            ? [{ id: "W01" as const }]
            : []),
          ...connectionWarnings(ctx.db, ctx.now),
          // A pause the user made is not a warning: they know about it.
          ...agents
            .filter(
              (a) => a.status === "suspended" && a.suspended_reason !== "user",
            )
            .map((a) => ({
              id: "W05" as const,
              agent_id: a.id,
              agent_name: a.name,
            })),
          ...failedMailWarnings(ctx.db, ctx.now),
          ...updateKeyWarnings(ctx.db, ctx.now),
        ],
        approvals: pending.map((row) => screenApproval(ctx, row)),
        // Revoked agents the user took off the list are left out.
        agents: agents
          .filter((a) => a.hidden_at === null)
          .map((a) => {
            const latestLog = listAuditLogsByAgent(ctx.db, a.id, {
              since: null,
              before: null,
              limit: 1,
            })[0];
            return {
              agent_id: a.id,
              name: a.name,
              avatar: screenAgentAvatarOf(a.id, a.avatar),
              status: a.status,
              suspended_reason: a.suspended_reason,
              ...planHold(ctx, a.id),
              credential_method: credentialMethodOf(ctx.db, a.id),
              address_count: countOwnedAddresses(ctx.db, a.id),
              addresses: listAddressesForAgent(ctx.db, a.id).map(
                (addr) => addr.address,
              ),
              pending_approval_count: countPendingApprovalsByAgent(
                ctx.db,
                a.id,
                ctx.now,
              ),
              last_used_at:
                a.last_used_at === null ? null : toIso(a.last_used_at),
              last_activity:
                latestLog === undefined
                  ? null
                  : {
                      operation: latestLog.operation,
                      result: latestLog.result,
                      at: toIso(latestLog.at),
                    },
              created_at: toIso(a.created_at),
            };
          }),
        // A stored language this version does not have falls back as a browser's would.
        locale: pickLocale(user?.locale ?? null),
        retention_days:
          user === null ? DEFAULT_RETENTION_DAYS : user.retention_days,
        profile: screenProfileOf(user),
        ...(input.include_setup &&
          user && {
            setup: {
              accountCreatedAt: user.created_at,
              firstAgent: agents.length === 0,
              ...(ctx.limits.edition === "hosted" && {
                plan: ctx.limits.limits.plan,
              }),
            },
          }),
        app_version: APP_VERSION,
        update_available: updateAvailable,
      },
      message_id: "A23",
    };
  },
};
