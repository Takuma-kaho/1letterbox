// IDs: a prefix for the kind, then a random part that is hard to guess.
// Each kind has its own type, so an address ID cannot be passed where an agent
// ID is expected.
// See docs/04_design/01_external/02_code_definition.md「2. IDの形」 and
// docs/04_design/02_internal/00_internal_design.md「8. 共通の決まり」
import { z } from "zod";
import { ID_RANDOM_LENGTH } from "./config";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

const PREFIXES = new Map<z.ZodType<string>, string>();

function idSchema<B extends string>(prefix: string) {
  const schema = z
    .string()
    .regex(new RegExp(`^${prefix}[a-z0-9]{${ID_RANDOM_LENGTH}}$`))
    .brand<B>();
  PREFIXES.set(schema, prefix);
  return schema;
}

export const UserId = idSchema<"UserId">("usr_");
export type UserId = z.infer<typeof UserId>;
export const SessionId = idSchema<"SessionId">("ses_");
export type SessionId = z.infer<typeof SessionId>;
export const NotificationTargetId = idSchema<"NotificationTargetId">("ntf_");
export type NotificationTargetId = z.infer<typeof NotificationTargetId>;
export const AgentId = idSchema<"AgentId">("agt_");
export type AgentId = z.infer<typeof AgentId>;
export const CredentialId = idSchema<"CredentialId">("cred_");
export type CredentialId = z.infer<typeof CredentialId>;
export const WaitId = idSchema<"WaitId">("wt_");
export type WaitId = z.infer<typeof WaitId>;
export const AddressId = idSchema<"AddressId">("adr_");
export type AddressId = z.infer<typeof AddressId>;
export const ServiceId = idSchema<"ServiceId">("svc_");
export type ServiceId = z.infer<typeof ServiceId>;
export const LedgerEntryId = idSchema<"LedgerEntryId">("led_");
export type LedgerEntryId = z.infer<typeof LedgerEntryId>;
export const MailConnectionId = idSchema<"MailConnectionId">("con_");
export type MailConnectionId = z.infer<typeof MailConnectionId>;
export const ViewRuleId = idSchema<"ViewRuleId">("vr_");
export type ViewRuleId = z.infer<typeof ViewRuleId>;
export const SendRuleId = idSchema<"SendRuleId">("sr_");
export type SendRuleId = z.infer<typeof SendRuleId>;
export const PersonalSenderId = idSchema<"PersonalSenderId">("ps_");
export type PersonalSenderId = z.infer<typeof PersonalSenderId>;
export const SenderKindId = idSchema<"SenderKindId">("snd_");
export type SenderKindId = z.infer<typeof SenderKindId>;
export const MailId = idSchema<"MailId">("m_");
export type MailId = z.infer<typeof MailId>;
export const AttachmentId = idSchema<"AttachmentId">("a_");
export type AttachmentId = z.infer<typeof AttachmentId>;
export const AttachmentRuleId = idSchema<"AttachmentRuleId">("ar_");
export type AttachmentRuleId = z.infer<typeof AttachmentRuleId>;
export const CodeId = idSchema<"CodeId">("cd_");
export type CodeId = z.infer<typeof CodeId>;
export const ApprovalId = idSchema<"ApprovalId">("req_");
export type ApprovalId = z.infer<typeof ApprovalId>;
export const OutgoingMailId = idSchema<"OutgoingMailId">("out_");
export type OutgoingMailId = z.infer<typeof OutgoingMailId>;
export const OutgoingAttachmentId = idSchema<"OutgoingAttachmentId">("oa_");
export type OutgoingAttachmentId = z.infer<typeof OutgoingAttachmentId>;
export const AuditLogId = idSchema<"AuditLogId">("log_");
export type AuditLogId = z.infer<typeof AuditLogId>;

/** Make a new ID of the kind of the given schema, as newId(AgentId). The random part comes from a secure source. */
export function newId<S extends z.ZodType<string>>(schema: S): z.output<S> {
  const prefix = PREFIXES.get(schema);
  if (prefix === undefined) throw new Error("Not an ID schema.");
  return schema.parse(prefix + randomPart(ID_RANDOM_LENGTH));
}

/**
 * Random letters and digits. Bytes of 252 and above are skipped, so every
 * character is equally likely (252 is the largest multiple of 36 under 256).
 */
export function randomPart(length: number): string {
  let out = "";
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const byte of bytes) {
      if (byte >= 252) continue;
      out += ALPHABET.charAt(byte % 36);
      if (out.length === length) break;
    }
  }
  return out;
}
