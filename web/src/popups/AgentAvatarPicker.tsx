// Fixed-height agent avatar picker overlay: Image upload (square center-crop)
// and 8-category Emoji + 18-color palette picker with sliding tab animation.
// Mounted persistently inside AgentDetailPopup to prevent re-render flicker.
// See docs/04_design/01_external/11_ui_design.md「6. 主要画面のUI表現ルール」
import {
  Apple,
  Bot,
  Car,
  Gamepad2,
  Lightbulb,
  PawPrint,
  Search,
  Smile,
  Star,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AVATAR_COLORS,
  type AvatarColor,
  type AvatarImageMime,
  type AvatarProvider,
} from "../../../src/shared/codes";
import type {
  AgentAvatarInput,
  ScreenAgentAvatar,
} from "../../../src/shared/screen-api";
import { AgentAvatar } from "../components/AgentAvatar";
import {
  PROVIDER_CATALOG,
  matchAgentProvider,
} from "../components/brand-icons";
import { Button } from "../components/Button";
import { ErrorMessage } from "../components/ErrorMessage";
import { SegmentedControl } from "../components/SegmentedControl";
import { cx } from "../components/cx";
import { t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";
import styles from "./AgentAvatarPicker.module.css";

type PickerTab = "provider" | "emoji" | "image";

type EmojiCategory = {
  id: string;
  labelKey: string;
  items: readonly string[];
};

const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
  {
    id: "ai",
    labelKey: "agent.avatar.cat.ai",
    items: [
      "✨",
      "🤖",
      "🧠",
      "⚡",
      "🔮",
      "🛸",
      "🛰️",
      "🧭",
      "💻",
      "🖥️",
      "⌨️",
      "🖱️",
      "📱",
      "🔌",
      "🔋",
      "💾",
      "📡",
      "🧬",
      "🔬",
      "🔭",
      "🛠️",
      "⚙️",
      "🔧",
      "🔩",
    ],
  },
  {
    id: "face",
    labelKey: "agent.avatar.cat.face",
    items: [
      "😀",
      "😃",
      "😄",
      "😁",
      "😆",
      "😅",
      "😂",
      "🤣",
      "😊",
      "😇",
      "🙂",
      "🙃",
      "😉",
      "😌",
      "😍",
      "🥰",
      "😘",
      "🤩",
      "😎",
      "🤓",
      "🧐",
      "🥳",
      "🤗",
      "🤔",
      "🤫",
      "🤭",
      "😏",
      "🤠",
      "👾",
      "👻",
      "👽",
      "🫡",
    ],
  },
  {
    id: "animal",
    labelKey: "agent.avatar.cat.animal",
    items: [
      "🐶",
      "🐱",
      "🐭",
      "🐹",
      "🐰",
      "🦊",
      "🐻",
      "🐼",
      "🐨",
      "🐯",
      "🦁",
      "🐮",
      "🐷",
      "🐸",
      "🐵",
      "🐔",
      "🐧",
      "🐦",
      "🦉",
      "🦅",
      "🐝",
      "🦋",
      "🐙",
      "🐳",
      "🐬",
      "🦖",
      "🌿",
      "🍀",
      "🌸",
      "🌻",
      "🌙",
      "☀️",
    ],
  },
  {
    id: "food",
    labelKey: "agent.avatar.cat.food",
    items: [
      "🍎",
      "🍊",
      "🍋",
      "🍌",
      "🍉",
      "🍇",
      "🍓",
      "🫐",
      "🍒",
      "🍑",
      "🥭",
      "🍍",
      "🥝",
      "🥑",
      "🍕",
      "🍔",
      "🍟",
      "🌮",
      "🍣",
      "🍜",
      "🍙",
      "🍩",
      "🍪",
      "🎂",
      "🍫",
      "🍿",
      "☕",
      "🍵",
      "🧋",
      "🧃",
      "🍺",
      "🍷",
    ],
  },
  {
    id: "work",
    labelKey: "agent.avatar.cat.work",
    items: [
      "✉️",
      "📬",
      "📨",
      "📩",
      "📤",
      "📥",
      "📦",
      "📁",
      "📂",
      "🗂️",
      "📝",
      "📋",
      "📌",
      "📍",
      "📎",
      "🔗",
      "🔑",
      "🗝️",
      "🔒",
      "🛡️",
      "🔔",
      "📣",
      "🔍",
      "📊",
      "📈",
      "💡",
      "🎯",
      "🚀",
      "🏆",
      "📅",
      "⏰",
      "🧭",
    ],
  },
  {
    id: "travel",
    labelKey: "agent.avatar.cat.travel",
    items: [
      "🚗",
      "🚕",
      "🚙",
      "🏎️",
      "✈️",
      "🛫",
      "🚁",
      "🚂",
      "🚄",
      "🚲",
      "🛴",
      "🛵",
      "⛵",
      "🚤",
      "🛳️",
      "🚀",
      "🏠",
      "🏢",
      "🏦",
      "🏥",
      "🏫",
      "🗼",
      "🗽",
      "🗾",
      "🌍",
      "🏔️",
      "🏖️",
      "🏝️",
      "🌋",
      "🏕️",
      "🎡",
      "🎢",
    ],
  },
  {
    id: "activity",
    labelKey: "agent.avatar.cat.activity",
    items: [
      "⚽",
      "🏀",
      "🏈",
      "⚾",
      "🎾",
      "🏐",
      "🎱",
      "🏓",
      "🏸",
      "⛳",
      "🎯",
      "🎳",
      "🎮",
      "🕹️",
      "🎲",
      "🧩",
      "♟️",
      "🎭",
      "🎨",
      "🎬",
      "🎤",
      "🎧",
      "🎼",
      "🎹",
      "🎸",
      "🎺",
      "🎻",
      "📚",
      "📷",
      "🎥",
      "🏅",
      "🥇",
    ],
  },
  {
    id: "symbol",
    labelKey: "agent.avatar.cat.symbol",
    items: [
      "❤️",
      "🧡",
      "💛",
      "💚",
      "💙",
      "💜",
      "🖤",
      "🤍",
      "💖",
      "⭐",
      "🌟",
      "💫",
      "🔥",
      "💧",
      "❄️",
      "🌈",
      "💎",
      "👑",
      "🎀",
      "🎁",
      "🎉",
      "🎊",
      "💯",
      "✅",
      "⚡",
      "♻️",
      "🌀",
      "🎵",
      "🎶",
      "💬",
      "💭",
      "♾️",
    ],
  },
];

const EMOJI_KEYWORDS: Readonly<Record<string, string>> = {
  "✨": "sparkle ai muse gemini キラキラ",
  "🤖": "robot bot ai ロボット",
  "🧠": "brain ai 脳 思考",
  "⚡": "zap bolt fast grok 雷 稲妻",
  "🔮": "crystal magic 魔法",
  "💻": "laptop code pc パソコン 開発",
  "🐶": "dog いぬ 犬",
  "🐱": "cat ねこ 猫",
  "🦊": "fox きつね 狐",
  "🦉": "owl ふくろう",
  "🐼": "panda パンダ",
  "🦁": "lion ライオン",
  "🌿": "leaf plant 葉 植物",
  "🌸": "flower sakura 花 桜",
  "🌙": "moon night 月 夜",
  "☀️": "sun 太陽 晴れ",
  "☕": "coffee cafe コーヒー",
  "🍵": "tea matcha お茶 抹茶",
  "🍕": "pizza ピザ",
  "🍣": "sushi 寿司",
  "✉️": "mail email letter メール 手紙",
  "📬": "mailbox inbox ポスト メール",
  "📨": "inbox receive 受信 メール",
  "🛡️": "shield security セキュリティ 防御",
  "🔑": "key auth 鍵 認証",
  "💡": "idea bulb 電球 ひらめき",
  "🚀": "rocket launch ロケット",
  "🚗": "car 車",
  "✈️": "plane flight 飛行機",
  "🎮": "game ゲーム",
  "🎨": "art design デザイン",
  "🎵": "music 音楽",
  "❤️": "heart love ハート",
  "⭐": "star 星",
  "🌟": "star glow 星 キラキラ",
  "🔥": "fire hot 火 炎",
  "💎": "diamond gem 宝石",
  "👑": "crown king 王冠",
};

const MAX_UPLOAD_BYTES = 150 * 1024;
const TARGET_IMAGE_SIZE = 160;

function categoryIcon(id: string) {
  switch (id) {
    case "ai":
      return <Bot size={16} strokeWidth={1.8} aria-hidden="true" />;
    case "face":
      return <Smile size={16} strokeWidth={1.8} aria-hidden="true" />;
    case "animal":
      return <PawPrint size={16} strokeWidth={1.8} aria-hidden="true" />;
    case "food":
      return <Apple size={16} strokeWidth={1.8} aria-hidden="true" />;
    case "work":
      return <Lightbulb size={16} strokeWidth={1.8} aria-hidden="true" />;
    case "travel":
      return <Car size={16} strokeWidth={1.8} aria-hidden="true" />;
    case "activity":
      return <Gamepad2 size={16} strokeWidth={1.8} aria-hidden="true" />;
    default:
      return <Star size={16} strokeWidth={1.8} aria-hidden="true" />;
  }
}

function parseAllowedMime(type: string): AvatarImageMime | null {
  if (type === "image/png" || type === "image/jpeg" || type === "image/webp") {
    return type;
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read image."));
    };
    reader.onerror = () => reject(new Error("Could not read image."));
    reader.readAsDataURL(file);
  });
}

async function prepareAvatarImage(file: File): Promise<{
  mime: AvatarImageMime;
  dataBase64: string;
  previewUrl: string;
} | null> {
  const mime = parseAllowedMime(file.type);
  if (mime === null) return null;

  const rawBuffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(rawBuffer);

  // Attempt client-side center square crop & resize to 160x160 via canvas.
  if (typeof document !== "undefined" && typeof Image !== "undefined") {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Image decode failed"));
        el.src = dataUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = TARGET_IMAGE_SIZE;
      canvas.height = TARGET_IMAGE_SIZE;
      const ctx = canvas.getContext("2d");
      if (ctx !== null && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - side) / 2;
        const sy = (img.naturalHeight - side) / 2;
        ctx.drawImage(
          img,
          sx,
          sy,
          side,
          side,
          0,
          0,
          TARGET_IMAGE_SIZE,
          TARGET_IMAGE_SIZE,
        );
        const outMime: AvatarImageMime =
          mime === "image/png" ? "image/png" : "image/jpeg";
        const encoded = canvas.toDataURL(outMime, 0.88);
        const comma = encoded.indexOf(",");
        if (comma !== -1) {
          const base64 = encoded.slice(comma + 1);
          const approxBytes = Math.floor((base64.length * 3) / 4);
          if (approxBytes <= MAX_UPLOAD_BYTES) {
            return { mime: outMime, dataBase64: base64, previewUrl: encoded };
          }
        }
      }
    } catch {
      // Fall back to direct bytes below (e.g. jsdom without canvas decoder).
    }
  }

  if (rawBytes.length === 0 || rawBytes.length > MAX_UPLOAD_BYTES) return null;
  const base64 = bytesToBase64(rawBytes);
  return {
    mime,
    dataBase64: base64,
    previewUrl: `data:${mime};base64,${base64}`,
  };
}

type PendingUpload = {
  mime: AvatarImageMime;
  dataBase64: string;
  previewUrl: string;
};

export type AgentAvatarPickerProps = {
  open: boolean;
  agentName: string;
  agentSeed?: string;
  currentAvatar: ScreenAgentAvatar | null;
  saving: boolean;
  onClose: () => void;
  onSave: (next: AgentAvatarInput) => Promise<void>;
  /** Show the brand icons tab. A person (the user) has none, so it is hidden. */
  withProviders?: boolean;
  /** Cover the whole screen instead of the popup it sits in. */
  floating?: boolean;
};

export function AgentAvatarPicker({
  open,
  agentName,
  agentSeed,
  currentAvatar,
  saving,
  onClose,
  onSave,
  withProviders = true,
  floating = false,
}: AgentAvatarPickerProps) {
  const { locale } = useApp();
  const titleId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const firstTab: PickerTab = withProviders ? "provider" : "emoji";
  const [tab, setTab] = useState<PickerTab>(firstTab);
  const [providerSearch, setProviderSearch] = useState("");
  const [selectedProvider, setSelectedProvider] =
    useState<AvatarProvider>("claude");
  const [category, setCategory] = useState("ai");
  const [search, setSearch] = useState("");
  const [selectedEmoji, setSelectedEmoji] = useState("✨");
  const [selectedColor, setSelectedColor] = useState<AvatarColor>("zinc");
  const [draftMode, setDraftMode] = useState<
    "default" | "provider" | "emoji" | "image"
  >("default");
  const [pendingUpload, setPendingUpload] = useState<PendingUpload | null>(
    null,
  );
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setProviderSearch("");
    setSearch("");
    setUploadError(null);
    setPendingUpload(null);
    if (currentAvatar?.kind === "provider") {
      setDraftMode("provider");
      setSelectedProvider(currentAvatar.provider);
      setTab(firstTab);
    } else if (currentAvatar?.kind === "emoji") {
      setDraftMode("emoji");
      setSelectedEmoji(currentAvatar.emoji);
      setSelectedColor(currentAvatar.color);
      setTab("emoji");
    } else if (currentAvatar?.kind === "image") {
      setDraftMode("image");
      setTab("image");
    } else {
      const autoProvider = matchAgentProvider(agentName);
      setDraftMode("default");
      setSelectedProvider(autoProvider ?? "claude");
      setSelectedEmoji("✨");
      setSelectedColor("zinc");
      setTab(firstTab);
    }
  }, [open, currentAvatar, agentName, firstTab]);

  const providersToShow = useMemo(() => {
    const q = providerSearch.trim().toLowerCase();
    if (q === "") return PROVIDER_CATALOG;
    return PROVIDER_CATALOG.filter(
      (entry) =>
        entry.label.toLowerCase().includes(q) ||
        entry.id.includes(q) ||
        entry.keywords.some((kw) => kw.includes(q)),
    );
  }, [providerSearch]);

  const emojisToShow = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === "") {
      return (
        EMOJI_CATEGORIES.find((c) => c.id === category)?.items ??
        EMOJI_CATEGORIES[0]?.items ??
        []
      );
    }
    const seen = new Set<string>();
    const results: string[] = [];
    for (const cat of EMOJI_CATEGORIES) {
      for (const em of cat.items) {
        if (seen.has(em)) continue;
        seen.add(em);
        const kw = EMOJI_KEYWORDS[em]?.toLowerCase() ?? "";
        if (em.includes(q) || kw.includes(q)) results.push(em);
      }
    }
    return results;
  }, [category, search]);

  const previewAvatar: ScreenAgentAvatar | null = useMemo(() => {
    if (draftMode === "provider") {
      return { kind: "provider", provider: selectedProvider };
    }
    if (draftMode === "image") {
      if (pendingUpload !== null) {
        return { kind: "image", url: pendingUpload.previewUrl };
      }
      if (currentAvatar?.kind === "image") return currentAvatar;
      return null;
    }
    if (draftMode === "emoji") {
      return { kind: "emoji", emoji: selectedEmoji, color: selectedColor };
    }
    return null;
  }, [
    draftMode,
    selectedProvider,
    pendingUpload,
    currentAvatar,
    selectedEmoji,
    selectedColor,
  ]);

  async function handleFileSelect(file: File | undefined) {
    if (file === undefined) return;
    setUploadError(null);
    const prepared = await prepareAvatarImage(file);
    if (prepared === null) {
      setUploadError(t(locale, "agent.avatar.invalidImage"));
      return;
    }
    setPendingUpload(prepared);
    setDraftMode("image");
  }

  async function handleCommit() {
    if (draftMode === "provider") {
      await onSave({ kind: "provider", provider: selectedProvider });
      onClose();
      return;
    }
    if (draftMode === "image") {
      if (pendingUpload !== null) {
        await onSave({
          kind: "image",
          mime: pendingUpload.mime,
          data_base64: pendingUpload.dataBase64,
        });
      }
      onClose();
      return;
    }
    if (draftMode === "emoji") {
      await onSave({
        kind: "emoji",
        emoji: selectedEmoji,
        color: selectedColor,
      });
      onClose();
      return;
    }
    onClose();
  }

  async function handleReset() {
    await onSave(null);
    onClose();
  }

  const autoMatchedProvider =
    draftMode === "default" ? matchAgentProvider(agentName) : null;

  return (
    <div
      aria-hidden={!open}
      className={cx(
        styles.overlay,
        floating && styles.overlayFloating,
        open && styles.overlayOpen,
      )}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={styles.card}
      >
        <div className={styles.header}>
          <div className={styles.headerLeft}>
            <AgentAvatar
              name={agentName}
              {...(agentSeed !== undefined ? { seed: agentSeed } : {})}
              avatar={previewAvatar}
              size="sm"
            />
            <h3 id={titleId} className={styles.title}>
              {t(locale, "agent.avatar.title")}
            </h3>
          </div>
          <button
            type="button"
            aria-label={t(locale, "common.close")}
            className={styles.closeBtn}
            onClick={onClose}
          >
            <X size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>

        <SegmentedControl
          ariaLabel={t(locale, "agent.avatar.title")}
          variant="rect"
          fullWidth
          value={tab}
          onChange={setTab}
          options={[
            ...(withProviders
              ? [
                  {
                    value: "provider" as const,
                    label: t(locale, "agent.avatar.tabProvider"),
                  },
                ]
              : []),
            { value: "emoji", label: t(locale, "agent.avatar.tabEmoji") },
            { value: "image", label: t(locale, "agent.avatar.tabImage") },
          ]}
        />

        <div className={styles.viewport}>
          <div
            className={cx(
              styles.track,
              tab === "provider"
                ? styles.trackProvider
                : tab === "emoji"
                  ? styles.trackEmoji
                  : styles.trackImage,
            )}
          >
            {/* Panel 0: Built-in AI Provider Icons */}
            <div className={styles.panelProvider}>
              <div className={styles.emojiBox}>
                <div className={styles.searchWrap}>
                  <Search
                    size={13}
                    strokeWidth={1.8}
                    className={styles.searchIcon}
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={providerSearch}
                    aria-label={t(locale, "agent.avatar.providerSearch")}
                    placeholder={t(locale, "agent.avatar.providerSearch")}
                    className={styles.searchInput}
                    onChange={(e) => setProviderSearch(e.target.value)}
                  />
                </div>

                <div className={styles.providerGrid}>
                  {providersToShow.length === 0 ? (
                    <div className={styles.emojiEmpty}>
                      {t(locale, "agent.avatar.noProvider")}
                    </div>
                  ) : (
                    providersToShow.map((entry) => {
                      const active =
                        (draftMode === "provider" &&
                          selectedProvider === entry.id) ||
                        (draftMode === "default" &&
                          autoMatchedProvider === entry.id);
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          aria-label={entry.label}
                          aria-pressed={active}
                          className={cx(
                            styles.providerBtn,
                            active && styles.providerBtnActive,
                          )}
                          onClick={() => {
                            setDraftMode("provider");
                            setSelectedProvider(entry.id);
                          }}
                        >
                          <AgentAvatar
                            name={entry.label}
                            avatar={{ kind: "provider", provider: entry.id }}
                            size="sm"
                          />
                          <span className={styles.providerLabel}>
                            {entry.label}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Panel 1: Emoji + Color Palette */}
            <div className={styles.panelEmoji}>
              <div className={styles.emojiBox}>
                <div className={styles.searchWrap}>
                  <Search
                    size={13}
                    strokeWidth={1.8}
                    className={styles.searchIcon}
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={search}
                    aria-label={t(locale, "agent.avatar.searchPlaceholder")}
                    placeholder={t(locale, "agent.avatar.searchPlaceholder")}
                    className={styles.searchInput}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>

                <div className={styles.emojiGrid}>
                  {emojisToShow.length === 0 ? (
                    <div className={styles.emojiEmpty}>
                      {t(locale, "agent.avatar.noEmoji")}
                    </div>
                  ) : (
                    emojisToShow.map((em) => {
                      const active =
                        draftMode === "emoji" && selectedEmoji === em;
                      return (
                        <button
                          key={em}
                          type="button"
                          aria-label={em}
                          aria-pressed={active}
                          className={cx(
                            styles.emojiBtn,
                            active && styles.emojiBtnActive,
                          )}
                          onClick={() => {
                            setDraftMode("emoji");
                            setSelectedEmoji(em);
                          }}
                        >
                          {em}
                        </button>
                      );
                    })
                  )}
                </div>

                <div className={styles.categoryBar}>
                  {EMOJI_CATEGORIES.map((cat) => {
                    const active = search.trim() === "" && category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        title={t(locale, cat.labelKey)}
                        aria-label={t(locale, cat.labelKey)}
                        aria-pressed={active}
                        className={cx(
                          styles.categoryBtn,
                          active && styles.categoryBtnActive,
                        )}
                        onClick={() => {
                          setCategory(cat.id);
                          setSearch("");
                        }}
                      >
                        {categoryIcon(cat.id)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={styles.paletteBox}>
                <div className={styles.paletteLabel}>
                  {t(locale, "agent.avatar.bgColor")}
                </div>
                <div className={styles.paletteGrid}>
                  {AVATAR_COLORS.map((color) => {
                    const active =
                      draftMode === "emoji" && selectedColor === color;
                    return (
                      <button
                        key={color}
                        type="button"
                        aria-label={color}
                        aria-pressed={active}
                        className={cx(
                          styles.swatch,
                          styles[`swatch_${color}`],
                          active && styles.swatchActive,
                        )}
                        onClick={() => {
                          setDraftMode("emoji");
                          setSelectedColor(color);
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Panel 2: Image Upload */}
            <div className={styles.panelImage}>
              <label
                className={styles.dropZone}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFileSelect(e.dataTransfer.files[0]);
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className={styles.fileInput}
                  onChange={(e) => {
                    void handleFileSelect(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <span className={styles.uploadIcon}>
                  <Upload size={18} strokeWidth={1.75} aria-hidden="true" />
                </span>
                <span className={styles.uploadTitle}>
                  {t(locale, "agent.avatar.uploadPrompt")}
                </span>
                <span className={styles.uploadHint}>
                  {t(locale, "agent.avatar.uploadHint")}
                </span>
              </label>
              {uploadError !== null && <ErrorMessage message={uploadError} />}
            </div>
          </div>
        </div>

        <div className={styles.footer}>
          <Button
            variant="danger-ghost"
            size="sm"
            disabled={saving}
            onClick={() => void handleReset()}
          >
            {t(locale, "agent.avatar.reset")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            isLoading={saving}
            onClick={() => void handleCommit()}
          >
            {t(locale, "agent.avatar.done")}
          </Button>
        </div>
      </div>
    </div>
  );
}
