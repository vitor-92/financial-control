import { BackupSettings } from "@/components/app/backup-settings";
import { RestoreSettings } from "@/components/app/restore-settings";
import { AssistantSettings, BankSettings, CopilotSettings, DemoSettings } from "@/components/app/service-settings";
import { Loading } from "@/components/ui/loading";
import { PageHeader } from "@/components/ui/primitives";
import { useScreen, useShell } from "@/lib/backend";

export function SettingsPage() {
  const { hasDemo } = useShell();
  const settings = useScreen("settings");
  if (!settings) return <Loading />;
  return (
    <>
      <PageHeader title="Configurações" subtitle="Backup, bancos e inteligência artificial. Tudo fica guardado só neste computador." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <BackupSettings settings={settings} />
        <RestoreSettings settings={settings} />
        <BankSettings bank={settings.bank} />
        <AssistantSettings assistant={settings.assistant} />
        <CopilotSettings command={settings.mcpCommand} />
        {hasDemo ? <DemoSettings /> : null}
      </div>
    </>
  );
}
