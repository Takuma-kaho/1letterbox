// Cross-agent address search popup (Cmd/Ctrl+K or top bar search button).
// Queries list_addresses({}) and filters live by service name, address, or
// agent name, linking straight to S03 Agent Detail or /mail?address={id}.
// See docs/04_design/02_internal/04_screen_detail.md「3-2. S10 ホーム」
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import type { ScreenAddress } from "../../../src/shared/screen-api";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { Input } from "../components/Input";
import { Popup } from "../components/Popup";
import { Table } from "../components/Table";
import { Text } from "../components/Text";
import { t } from "../lib/i18n";
import { useApp } from "../shell/AppContext";

export type SearchPopupProps = {
  open: boolean;
  onClose: () => void;
};

export function SearchPopup({ open, onClose }: SearchPopupProps) {
  const { locale, api, navigate } = useApp();
  const [query, setQuery] = useState("");
  const [addresses, setAddresses] = useState<readonly ScreenAddress[]>([]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    void api.call("list_addresses", {}).then((outcome) => {
      if (
        outcome.kind === "result" &&
        outcome.result.status === "ok" &&
        outcome.result.data !== undefined
      ) {
        setAddresses(outcome.result.data.addresses);
      }
    });
  }, [open, api]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered =
    q === ""
      ? addresses
      : addresses.filter((addr) => {
          const hay = [
            addr.address,
            addr.owner_agent_name ?? "",
            ...addr.services.map((s) => s.name ?? ""),
            ...addr.shared_with.map((s) => s.name),
          ]
            .join(" ")
            .toLowerCase();
          return hay.includes(q);
        });

  return (
    <Popup
      open={open}
      onClose={onClose}
      title={t(locale, "search.title")}
      size="md"
      closeLabel={t(locale, "common.close")}
    >
      <Input
        type="search"
        value={query}
        placeholder={t(locale, "search.placeholder")}
        ariaLabel={t(locale, "search.title")}
        prefixIcon={<Search size={15} strokeWidth={1.75} />}
        onChange={(e) => setQuery(e.target.value)}
      />

      {filtered.length === 0 ? (
        <EmptyState title={t(locale, "search.empty")} />
      ) : (
        <Table
          columns={[
            { key: "address", label: t(locale, "agent.address.colAddress") },
            { key: "service", label: t(locale, "agent.address.colService") },
            { key: "actions", label: "", align: "right" },
          ]}
          rows={filtered}
          rowKey={(row) => row.address_id}
          renderCell={(row, key) => {
            if (key === "address") {
              return (
                <div>
                  <Text variant="secondary" mono>
                    {row.address}
                  </Text>
                  {row.owner_agent_name !== null && (
                    <Text variant="caption" tone="muted">
                      {row.owner_agent_name}
                    </Text>
                  )}
                </div>
              );
            }
            if (key === "service") {
              const names = row.services
                .map((s) => s.name)
                .filter((n): n is string => n !== null);
              return names.length === 0 ? "—" : names.join(", ");
            }
            return (
              <div>
                {row.owner_agent_id !== null && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      const ownerId = row.owner_agent_id;
                      if (ownerId !== null) {
                        onClose();
                        navigate(`/agents/${ownerId}?tab=addresses`);
                      }
                    }}
                  >
                    {t(locale, "search.openAgent")}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onClose();
                    navigate(`/mail?address=${row.address_id}`);
                  }}
                >
                  {t(locale, "search.openMail")}
                </Button>
              </div>
            );
          }}
        />
      )}
    </Popup>
  );
}
