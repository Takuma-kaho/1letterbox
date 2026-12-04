// Development-only interactive catalog displaying every design token and UI
// primitive in all states at /_dev/components. Tree-shaken out of production
// builds via import.meta.env.DEV.
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Plus,
  Search,
  ShieldAlert,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../components/Button";
import { ConfirmPopup } from "../components/ConfirmPopup";
import { CountBadge } from "../components/CountBadge";
import { DropdownMenu } from "../components/DropdownMenu";
import { EmptyState } from "../components/EmptyState";
import { ErrorMessage } from "../components/ErrorMessage";
import { Input } from "../components/Input";
import { Popup, type PopupSize } from "../components/Popup";
import { Select } from "../components/Select";
import { StatusTag } from "../components/StatusTag";
import { Switch } from "../components/Switch";
import { Table } from "../components/Table";
import { Tabs } from "../components/Tabs";
import { Text } from "../components/Text";
import { Toast } from "../components/Toast";
import { WarningBanner } from "../components/WarningBanner";
import styles from "./ComponentCatalog.module.css";

type SampleRow = {
  id: string;
  address: string;
  service: string;
  status: "active" | "paused";
};

const SAMPLE_ROWS: readonly SampleRow[] = [
  {
    id: "a1",
    address: "github-a8f2@agent.example.com",
    service: "GitHub",
    status: "active",
  },
  {
    id: "a2",
    address: "shop-9c1d@agent.example.com",
    service: "Acme Shop",
    status: "paused",
  },
];

const SWATCHES = [
  { name: "--bg-canvas", cls: styles.swCanvas },
  { name: "--bg-surface", cls: styles.swSurface },
  { name: "--bg-subtle", cls: styles.swSubtle },
  { name: "--bg-hover", cls: styles.swHover },
  { name: "--bg-active", cls: styles.swActive },
  { name: "--accent", cls: styles.swAccent },
  { name: "--warning-bg", cls: styles.swWarning },
  { name: "--danger-bg", cls: styles.swDanger },
] as const;

export function ComponentCatalog() {
  const [name, setName] = useState("Muse-Main");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("notice");
  const [showAuth, setShowAuth] = useState(false);
  const [activeTab, setActiveTab] = useState("inbox");
  const [popupSize, setPopupSize] = useState<PopupSize | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Text variant="pageTitle">UI Component Catalog (Dev Only)</Text>
        <Text variant="secondary" tone="secondary">
          Edit web/src/styles/tokens.css or any *.module.css to refine styles
          live with Vite HMR.
        </Text>
      </header>

      <section className={styles.section}>
        <Text variant="sectionTitle">Tokens</Text>
        <div className={styles.swatches}>
          {SWATCHES.map((s) => (
            <div key={s.name} className={styles.swatchCard}>
              <div className={s.cls} />
              <Text variant="caption" mono tone="secondary">
                {s.name}
              </Text>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <Text variant="sectionTitle">Text</Text>
        <div className={styles.stack}>
          <Text variant="pageTitle">Page title (19px / 600)</Text>
          <Text variant="sectionTitle">Section title (14px / 600)</Text>
          <Text variant="body">Body text (14px / 400)</Text>
          <Text variant="secondary" tone="secondary">
            Secondary text (13px / 400)
          </Text>
          <Text variant="caption" tone="muted" mono>
            2026-12-04 12:30:00 · addr_01h9x
          </Text>
        </div>
      </section>

      <section className={styles.section}>
        <Text variant="sectionTitle">Button</Text>
        <div className={styles.row}>
          <Button
            variant="primary"
            icon={<Plus size={15} strokeWidth={1.75} />}
          >
            Primary
          </Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="danger-ghost">Danger ghost</Button>
          <Button variant="primary" size="sm">
            Small
          </Button>
          <Button variant="primary" disabled>
            Disabled
          </Button>
          <Button variant="primary" isLoading>
            Loading
          </Button>
        </div>
      </section>

      <section className={styles.section}>
        <Text variant="sectionTitle">Input / Select / Switch</Text>
        <div className={styles.grid}>
          <Input
            label="Agent name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            label="Search (quiet focus)"
            type="search"
            value={query}
            placeholder="Service, address, agent..."
            prefixIcon={<Search size={15} strokeWidth={1.75} />}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Input
            label="Error state"
            value=""
            mono
            error="This field is required."
            placeholder="bot@agent.example.com"
            onChange={() => undefined}
          />
          <Select
            label="Mail kind"
            value={kind}
            options={[
              { value: "notice", label: "Notice" },
              { value: "auth", label: "Auth" },
              { value: "promo", label: "Promo" },
            ]}
            onChange={(e) => setKind(e.target.value)}
          />
          <Switch
            label="Show auth mails"
            description="Allow reading verification emails"
            checked={showAuth}
            onChange={setShowAuth}
          />
        </div>
      </section>

      <section className={styles.section}>
        <Text variant="sectionTitle">StatusTag &amp; CountBadge</Text>
        <div className={styles.row}>
          <StatusTag
            tone="neutral"
            icon={<CheckCircle2 size={13} strokeWidth={1.75} />}
            label="Active"
          />
          <StatusTag
            tone="neutral"
            icon={<ArrowDownLeft size={13} strokeWidth={1.75} />}
            label="Received"
          />
          <StatusTag
            tone="accent"
            icon={<ArrowUpRight size={13} strokeWidth={1.75} />}
            label="Sent"
          />
          <StatusTag
            tone="warning"
            icon={<AlertTriangle size={13} strokeWidth={1.75} />}
            label="Quarantined"
          />
          <StatusTag
            tone="danger"
            icon={<ShieldAlert size={13} strokeWidth={1.75} />}
            label="Suspended"
          />
          <CountBadge count={3} />
          <CountBadge count={24} />
        </div>
      </section>

      <section className={styles.section}>
        <Text variant="sectionTitle">
          WarningBanner / ErrorMessage / EmptyState
        </Text>
        <div className={styles.stack}>
          <WarningBanner
            message="W05: Muse-Dev is suspended due to unusual activity."
            action={
              <Button variant="secondary" size="sm">
                Review
              </Button>
            }
          />
          <WarningBanner
            emphasis="strong"
            message="W09: Sending from your personal email address."
          />
          <ErrorMessage
            message="E02: Cannot connect. Wait a moment, then try again."
            action={
              <Button variant="secondary" size="sm">
                Retry
              </Button>
            }
          />
          <EmptyState
            title="No waiting approvals"
            description="New requests will appear here."
          />
        </div>
      </section>

      <section className={styles.section}>
        <Text variant="sectionTitle">Tabs &amp; Table &amp; DropdownMenu</Text>
        <div className={styles.stack}>
          <Tabs
            ariaLabel="Mail tabs"
            activeId={activeTab}
            onChange={setActiveTab}
            items={[
              { id: "inbox", label: "Inbox" },
              { id: "all", label: "All" },
              { id: "quarantine", label: "Quarantine", count: 2 },
            ]}
          />
          <Table
            columns={[
              { key: "address", label: "Address" },
              { key: "service", label: "Service" },
              { key: "status", label: "Status" },
              { key: "actions", label: "", align: "right" },
            ]}
            rows={SAMPLE_ROWS}
            rowKey={(r) => r.id}
            renderCell={(r, key) => {
              if (key === "address")
                return (
                  <Text variant="secondary" mono>
                    {r.address}
                  </Text>
                );
              if (key === "service") return r.service;
              if (key === "status") {
                return r.status === "active" ? (
                  <StatusTag
                    tone="neutral"
                    icon={<CheckCircle2 size={13} strokeWidth={1.75} />}
                    label="Active"
                  />
                ) : (
                  <StatusTag
                    tone="warning"
                    icon={<AlertTriangle size={13} strokeWidth={1.75} />}
                    label="Paused"
                  />
                );
              }
              return (
                <DropdownMenu
                  triggerLabel="Row actions"
                  items={[
                    {
                      id: "mail",
                      label: "View mail",
                      onSelect: () => setToastMessage(`Opened ${r.service}`),
                    },
                    {
                      id: "del",
                      label: "Delete address",
                      tone: "danger",
                      onSelect: () => setConfirmOpen(true),
                    },
                  ]}
                />
              );
            }}
          />
        </div>
      </section>

      <section className={styles.section}>
        <Text variant="sectionTitle">Popup / ConfirmPopup / Toast</Text>
        <div className={styles.row}>
          <Button onClick={() => setPopupSize("sm")}>Open sm popup</Button>
          <Button onClick={() => setPopupSize("md")}>Open md popup</Button>
          <Button onClick={() => setPopupSize("lg")}>Open lg popup</Button>
          <Button variant="danger" onClick={() => setConfirmOpen(true)}>
            Open ConfirmPopup
          </Button>
          <Button
            onClick={() => setToastMessage("I12: Discarded quarantined mail.")}
          >
            Show Toast
          </Button>
        </div>
      </section>

      <Popup
        open={popupSize !== null}
        size={popupSize ?? "md"}
        title={`Sample popup (${popupSize ?? "md"})`}
        onClose={() => setPopupSize(null)}
        footer={
          <Button variant="primary" onClick={() => setPopupSize(null)}>
            Done
          </Button>
        }
      >
        <Text variant="secondary" tone="secondary">
          Press Escape, click close, or click the backdrop to dismiss.
        </Text>
      </Popup>

      <ConfirmPopup
        open={confirmOpen}
        title="Delete address?"
        message="This address cannot be reused after deletion."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          setToastMessage("Confirmed action.");
        }}
      />

      <Toast
        message={toastMessage}
        actionLabel="Undo"
        onAction={() => setToastMessage("Undone.")}
        onDismiss={() => setToastMessage(null)}
      />
    </main>
  );
}
