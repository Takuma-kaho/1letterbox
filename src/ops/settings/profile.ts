// The user's own name and icon, shown in the top bar and in settings.
// Only the user runs these.
// See docs/04_design/02_internal/04_screen_detail.md「3-9. S07 設定（固定高さ2ペインポップアップ：アカウント・一般・データ管理＋S06・S08・S09を統合）」
import {
  SCREEN_API,
  type ParsedScreenInput,
  type ScreenAgentAvatar,
  type ScreenOutput,
  type ScreenProfile,
} from "../../shared/screen-api";
import { deleteFiles, profileAvatarFileKey, putFile } from "../../store/files";
import {
  getUser,
  setUserAvatar,
  setUserDisplayName,
  type UserRow,
} from "../../store/users";
import {
  decodeBase64Bytes,
  matchesImageMagic,
  parseStoredAgentAvatar,
  toArrayBuffer,
} from "../agents/manage-agents";
import type { OperationDefinition } from "../core/operation";

/** Where the screen fetches the user's uploaded icon. */
export const PROFILE_AVATAR_PATH = "/api/avatars/profile";

/** The user as the screen shows them. Before setup there is no user yet. */
export function screenProfileOf(user: UserRow | null): ScreenProfile {
  if (user === null) return { name: "", github_login: "", avatar: null };
  const stored = parseStoredAgentAvatar(user.avatar);
  let avatar: ScreenAgentAvatar | null = null;
  if (stored?.kind === "emoji") {
    avatar = { kind: "emoji", emoji: stored.emoji, color: stored.color };
  } else if (stored?.kind === "image") {
    avatar = {
      kind: "image",
      url: `${PROFILE_AVATAR_PATH}?v=${stored.version}`,
    };
  }
  return {
    name: user.display_name ?? user.github_login,
    github_login: user.github_login,
    avatar,
  };
}

/** rename_profile: the user's own name. Empty goes back to the GitHub login. */
export const renameProfile: OperationDefinition<
  ParsedScreenInput<"rename_profile">,
  never
> = {
  name: "rename_profile",
  actors: ["user"],
  input: SCREEN_API.rename_profile.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  run(ctx, input) {
    setUserDisplayName(ctx.db, input.name === "" ? null : input.name);
    return { status: "ok", message_id: "I05" };
  },
  storedResult: (result) => result,
};

type PreparedProfileAvatar =
  | { kind: "clear" }
  | { kind: "image"; bytes: Uint8Array }
  | { kind: "invalid" };

/**
 * set_profile_avatar: the user's own icon, an emoji with a color or an
 * uploaded image. The image goes to R2 after the row is saved, the same way
 * as an agent's icon.
 */
export const setProfileAvatar: OperationDefinition<
  ParsedScreenInput<"set_profile_avatar">,
  ScreenOutput<"set_profile_avatar">,
  PreparedProfileAvatar
> = {
  name: "set_profile_avatar",
  actors: ["user"],
  input: SCREEN_API.set_profile_avatar.input,
  writes: true,
  tier: () => 3,
  inScope: () => true,
  prepare(_config, rawInput): Promise<PreparedProfileAvatar> {
    const parsed = SCREEN_API.set_profile_avatar.input.safeParse(rawInput);
    if (!parsed.success) return Promise.resolve({ kind: "invalid" });
    const { avatar } = parsed.data;
    if (avatar === null || avatar.kind === "emoji") {
      return Promise.resolve({ kind: "clear" });
    }
    const bytes = decodeBase64Bytes(avatar.data_base64);
    if (bytes === null || !matchesImageMagic(bytes, avatar.mime)) {
      return Promise.resolve({ kind: "invalid" });
    }
    return Promise.resolve({ kind: "image", bytes });
  },
  run(ctx, input, prepared) {
    if (input.avatar?.kind === "image" && prepared.kind !== "image") {
      return { status: "invalid_input", message_id: "A05" };
    }
    const stored =
      input.avatar === null
        ? null
        : input.avatar.kind === "emoji"
          ? JSON.stringify({
              kind: "emoji",
              emoji: input.avatar.emoji,
              color: input.avatar.color,
            })
          : JSON.stringify({
              kind: "image",
              mime: input.avatar.mime,
              version: ctx.now,
            });
    setUserAvatar(ctx.db, stored);
    return {
      status: "ok",
      data: { avatar: screenProfileOf(getUser(ctx.db)).avatar },
      message_id: "I05",
    };
  },
  async afterCommit(env, step, prepared) {
    if ("waiting" in step || step.status !== "ok") return step;
    const files = env.config.files;
    if (files === undefined || prepared.kind === "invalid") return step;
    const userId = env.commit((ctx) => getUser(ctx.db)?.id ?? null);
    if (userId === null) return step;
    const key = profileAvatarFileKey(userId);
    if (prepared.kind === "image") {
      await putFile(files, key, toArrayBuffer(prepared.bytes));
    } else {
      await deleteFiles(files, [key]);
    }
    return step;
  },
  storedResult: (result) => result,
};
