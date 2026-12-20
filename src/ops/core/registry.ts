// The operations that exist in this version, by name.
// See docs/04_design/01_external/10_operation_list.md「4. 版ごとの範囲」
import { decisionOperations } from "../approvals/approve";
import { changePermission } from "../agents/change-permission";
import { createAddress, createAgentAddress } from "../addresses/create-address";
import { getAttachment } from "../mails/get-attachment";
import {
  getUpdateStatus,
  removeUpdateKey,
  setUpdateKey,
  startUpdate,
} from "../settings/update";
import { getCode } from "../mails/get-code";
import { getMyPermissions } from "../agents/get-my-permissions";
import { getHomeSummary } from "../settings/home-summary";
import { listApprovals } from "../approvals/list-approvals";
import { listLedger } from "../addresses/list-ledger";
import { listLogs } from "../settings/list-logs";
import { deleteAllData } from "../settings/delete-all-data";
import { exportData } from "../settings/export-data";
import {
  addNotificationTarget,
  listNotificationTargetsOp,
  removeNotificationTarget,
  testNotification,
} from "../notifications/notification-targets";
import {
  changeLocale,
  changeRetention,
  listSessions,
  revokeSession,
} from "../settings/general-settings";
import { listMails } from "../mails/list-mails";
import { listMyLogs } from "../settings/list-my-logs";
import { listMyWaits } from "../approvals/list-my-waits";
import {
  addAddressService,
  deleteAddress,
  listAddresses,
  removeAddressService,
  setSenderKind,
  shareAgentAddress,
  transferAgentAddress,
  unshareAgentAddress,
  updateAddressService,
} from "../addresses/manage-addresses";
import {
  addServiceDomain,
  deleteMailOp,
  discardQuarantined,
  listAllMails,
  readAnyMail,
  releaseQuarantined,
  restoreMailOp,
  restoreQuarantined,
  setMailHiddenOp,
} from "../mails/manage-mails";
import {
  changeAgentPermission,
  getAgent,
  registerAgent,
  renameAgentOp,
  hideAgentOp,
  pauseAgentOp,
  resumeAgentOp,
  revokeAgentOp,
  unhideAgentOp,
  setAgentAvatarOp,
} from "../agents/manage-agents";
import { renameProfile, setProfileAvatar } from "../settings/profile";
import {
  connectMail,
  disconnectMail,
  disconnectSending,
  listMailConnections,
  regenerateForwardAddress,
} from "../connections/mail-connections";
import { pauseAddress, resumeAddress } from "../addresses/pause-address";
import {
  addPersonalSendRule,
  allowPersonalSender,
} from "../send/personal-senders";
import { readMail } from "../mails/read-mail";
import { registerService } from "../addresses/register-service";
import type { AnyOperation, OperationRegistry } from "./run-operation";
import { sendMail } from "../send/send-mail";
import { suspendSelf } from "../agents/suspend-self";
import { unregisterService } from "../addresses/unregister-service";
import { unshareAddress } from "../addresses/unshare-address";
import { shareAddress, transferAddress } from "../addresses/hand-over-address";

const DEFINITIONS: readonly AnyOperation[] = [
  createAddress,
  registerService,
  listLedger,
  unregisterService,
  listMails,
  readMail,
  getCode,
  getAttachment,
  sendMail,
  pauseAddress,
  resumeAddress,
  unshareAddress,
  getMyPermissions,
  changePermission,
  suspendSelf,
  listMyLogs,
  listMyWaits,
  deleteAddress,
  transferAddress,
  shareAddress,
  setSenderKind,
  changeRetention,
  disconnectMail,
];

export const OPERATIONS: OperationRegistry = new Map(
  [
    ...DEFINITIONS,
    getUpdateStatus,
    setUpdateKey,
    removeUpdateKey,
    startUpdate,
    listApprovals,
    getHomeSummary,
    registerAgent,
    getAgent,
    renameAgentOp,
    setAgentAvatarOp,
    revokeAgentOp,
    hideAgentOp,
    unhideAgentOp,
    pauseAgentOp,
    resumeAgentOp,
    changeAgentPermission,
    listAddresses,
    createAgentAddress,
    addAddressService,
    updateAddressService,
    removeAddressService,
    transferAgentAddress,
    shareAgentAddress,
    unshareAgentAddress,
    listAllMails,
    readAnyMail,
    deleteMailOp,
    restoreMailOp,
    setMailHiddenOp,
    addServiceDomain,
    releaseQuarantined,
    discardQuarantined,
    restoreQuarantined,
    listMailConnections,
    connectMail,
    regenerateForwardAddress,
    disconnectSending,
    allowPersonalSender,
    addPersonalSendRule,
    listLogs,
    changeLocale,
    renameProfile,
    setProfileAvatar,
    listSessions,
    revokeSession,
    exportData,
    deleteAllData,
    listNotificationTargetsOp,
    addNotificationTarget,
    removeNotificationTarget,
    testNotification,
    // approve runs approved operations, found here when it runs.
    ...decisionOperations((name) => OPERATIONS.get(name)),
  ].map((op) => [op.name, op]),
);
