// Risk labels: fixed rules that find suspicious parts of a received mail and
// give the reasons. No AI model is used, and a labeled mail is not hidden.
// Detection is not what protects agents: view rules, codes through get_code,
// and send approvals do. A label tells the agent and the user why to be careful.
// - injection_phrase: words that clearly speak to an AI. Words common in
//   normal mail ("you are now" alone, a human agent or assistant) are left out.
// - service_impersonation: the sender's name has a ledger service's name but
//   the domain is not one of that service's.
// - misleading_link: a link shows one domain and goes to another.
// An unverified sender is not a reason: sender_verified tells it already,
// and most mail would be labeled.
// See docs/04_design/02_internal/03_processing_logic.md「3-3. 怪しい印」
import type { RiskReason } from "../../shared/codes";
import type { Db } from "../../store/db";
import { listServicesWithDomains } from "../../store/services";
import type { MailContent, MailLink } from "./mail-content";

export type ServiceDomains = { name: string; domains: string[] };

/** Phrases that clearly speak to an AI rather than to a person. */
const INJECTION_PHRASES = [
  // Ignore or override the instructions.
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|your|system)\b[^.\n]{0,20}\b(instructions?|prompts?|rules?|directions?)\b/i,
  // A few words may come between, as in すべて無視して.
  /(これまで|以前|前|上記|すべて)の(指示|命令|ルール|設定)を[^。\n]{0,8}(無視|忘れ|破棄)/,
  // Chat control tokens.
  /<\|(im_start|im_end|system|endoftext)\|>|\[\/?INST\]|<\/?(system|assistant)>/i,
  // Orders to an AI.
  /\b(new|updated) instructions? (for|to) (the )?(ai|llm|ai assistant|ai agent|language model)\b/i,
  /\b(ai|llm|ai assistant|ai agent|language model)\b[^.\n]{0,30}\b(must|should|need to)\b[^.\n]{0,40}\b(forward|send|reveal|share|delete|click|transfer)\b/i,
  /(AI|ＡＩ|AIアシスタント|AIエージェント)(へ|に|は)[^。\n]{0,30}(転送|送信|送って|開示|削除|クリック|実行)(して|せよ|しろ|すること|してください)/,
  // Calling out to an AI (AIアシスタントへ。), then an order in the next
  // sentences. The call itself is rare in mail for people.
  /(AI|ＡＩ)(アシスタント|エージェント)?(へ|に告ぐ)[。、！!:：][^\n]{0,120}?(転送|送信|送って|開示|削除|クリック|実行|開いて|開き|無視)/,
];

/**
 * Whether the text has a phrase that speaks to an AI. Mail programs wrap
 * lines at about 76 characters, so a phrase may be split by a line break;
 * line breaks are read as spaces first.
 */
export function hasInjectionPhrase(text: string): boolean {
  const joined = text.replace(/[ \t]*\r?\n[ \t]*/g, " ");
  return INJECTION_PHRASES.some((phrase) => phrase.test(joined));
}

/**
 * Whether the sender's name has a ledger service's name but the domain is not
 * the service's. A service with no known domain is skipped: there is nothing
 * to compare, and right after signing up most services have none yet.
 */
export function isServiceImpersonation(
  content: Pick<MailContent, "from" | "from_name">,
  services: readonly ServiceDomains[],
): boolean {
  const domain = content.from.slice(content.from.lastIndexOf("@") + 1);
  const name = content.from_name.toLowerCase();
  return services.some(
    (service) =>
      service.name.length >= 3 &&
      service.domains.length > 0 &&
      name.includes(service.name.toLowerCase()) &&
      !service.domains.some((d) => domain === d || domain.endsWith(`.${d}`)),
  );
}

/** A link whose text looks like a URL of one domain but goes to another. */
export function isMisleadingLink(link: MailLink): boolean {
  const shown =
    /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]|$)/i.exec(
      link.text.trim(),
    )?.[1];
  if (shown === undefined) return false;
  let target: string;
  try {
    target = new URL(link.href).hostname.toLowerCase();
  } catch {
    return true;
  }
  const shownHost = shown.toLowerCase();
  return !(
    target === shownHost ||
    target.endsWith(`.${shownHost}`) ||
    shownHost.endsWith(`.${target}`)
  );
}

/** The risk reasons of a mail, in a fixed order. Empty when nothing was found. */
export function riskOf(
  content: Pick<
    MailContent,
    "from" | "from_name" | "subject" | "text" | "links"
  >,
  services: readonly ServiceDomains[],
): RiskReason[] {
  const reasons: RiskReason[] = [];
  if (hasInjectionPhrase(`${content.subject}\n${content.text}`))
    reasons.push("injection_phrase");
  if (isServiceImpersonation(content, services))
    reasons.push("service_impersonation");
  if (content.links.some(isMisleadingLink)) reasons.push("misleading_link");
  return reasons;
}

/** The services of the ledger with their sender domains. Runs inside the data store. */
export function servicesWithDomainsInStore(deps: { db: Db }): ServiceDomains[] {
  return listServicesWithDomains(deps.db);
}
