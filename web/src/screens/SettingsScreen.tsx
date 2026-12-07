// Compatibility wrapper around SettingsPopup for direct screen imports/tests.
// Settings is presented as a fixed-height 2-pane popup (SettingsPopup).
import {
  SETTINGS_SECTIONS,
  SettingsPopup,
  type SettingsSection,
} from "../popups/SettingsPopup";
import { useApp } from "../shell/AppContext";

export { SETTINGS_SECTIONS, type SettingsSection };

export function SettingsScreen({
  tab,
  initialAgentId,
}: {
  tab?: string | undefined;
  initialAgentId?: string | undefined;
}) {
  const { navigate } = useApp();
  return (
    <SettingsPopup
      open
      tab={tab}
      {...(initialAgentId !== undefined ? { initialAgentId } : {})}
      onClose={() => navigate("/")}
    />
  );
}
