import { ArrowLeftRight, Building2, CalendarClock, Calculator, ChartColumn, LayoutDashboard, PiggyBank, Settings, Tags, Target, Wand2 } from "lucide-react";
import { Component, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@/components/ui/ask";
import { ScopeSwitcher } from "@/components/layout/scope-switcher";
import { Sidebar, type NavItem } from "@/components/layout/sidebar";
import { Loading } from "@/components/ui/loading";
import { Button } from "@/components/ui/primitives";
import { errorText, refresh, ShellContext, useScreen } from "@/lib/backend";
import { useLocation } from "@/lib/router";
import { AccountsPage } from "@/pages/accounts";
import { BudgetsPage } from "@/pages/budgets";
import { CategoriesPage } from "@/pages/categories";
import { GoalsPage } from "@/pages/goals";
import { OverviewPage } from "@/pages/overview";
import { PlanningPage } from "@/pages/planning";
import { RecurringPage } from "@/pages/recurring";
import { ReportsPage } from "@/pages/reports";
import { RulesPage } from "@/pages/rules";
import { SettingsPage } from "@/pages/settings";
import { TransactionsPage } from "@/pages/transactions";

const ROUTES: (NavItem & { Page: ComponentType })[] = [
  { path: "/", label: "Visão geral", Icon: LayoutDashboard, Page: OverviewPage },
  { path: "/transacoes", label: "Transações", Icon: ArrowLeftRight, Page: TransactionsPage },
  { path: "/orcamentos", label: "Orçamentos", Icon: PiggyBank, Page: BudgetsPage },
  { path: "/metas", label: "Metas", Icon: Target, Page: GoalsPage },
  { path: "/planejamento", label: "Planejamento", Icon: Calculator, Page: PlanningPage },
  { path: "/recorrentes", label: "Recorrentes", Icon: CalendarClock, Page: RecurringPage },
  { path: "/relatorios", label: "Relatórios", Icon: ChartColumn, Page: ReportsPage },
  { path: "/contas", label: "Contas", Icon: Building2, Page: AccountsPage },
  { path: "/categorias", label: "Categorias", Icon: Tags, Page: CategoriesPage },
  { path: "/regras", label: "Regras", Icon: Wand2, Page: RulesPage },
  { path: "/configuracoes", label: "Configurações", Icon: Settings, Page: SettingsPage },
];

/** Opens the profile, then shows the app; or explains why the data could not be opened. */
export function Root() {
  const [problem, setProblem] = useState<string | null>();
  const [attempt, setAttempt] = useState<"open_profile" | "start_over">("open_profile");
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let wanted = true;
    invoke(attempt).then(
      () => wanted && setProblem(null),
      (error) => wanted && setProblem(errorText(error)),
    );
    return () => {
      wanted = false;
    };
  }, [attempt, tries]);

  if (problem === undefined) return <Loading />;
  if (problem === null) return <App />;
  const retry = (next: typeof attempt) => {
    setProblem(undefined);
    setAttempt(next);
    setTries((n) => n + 1);
  };
  return (
    <main className="mx-auto max-w-xl px-6 py-20">
      <h1 className="text-2xl font-semibold tracking-tight">Não consegui abrir seus dados</h1>
      <p role="alert" className="mt-3 text-ink-2">
        {problem}
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => retry("open_profile")}>
          Tentar de novo
        </Button>
        <Button
          onClick={async () => {
            if (await ask("Começar com um perfil vazio? Os arquivos atuais são guardados à parte, não apagados.", "Começar vazio")) retry("start_over");
          }}
        >
          Começar vazio e restaurar um backup
        </Button>
      </div>
      <p className="mt-4 text-sm text-ink-3">Para restaurar em seguida, vá em Configurações e tenha em mãos a sua chave de recuperação.</p>
    </main>
  );
}

function App() {
  return (
    <Recover>
      <Window />
    </Recover>
  );
}

function Window() {
  const { path } = useLocation();
  const shell = useScreen("shell");
  useEffect(() => {
    // Braces matter: recent WebView2 returns a promise here, which React would take for a cleanup.
    void window.scrollTo({ top: 0 });
  }, [path]);
  if (!shell) return <Loading />;
  const { Page } = ROUTES.find((route) => route.path === path) ?? ROUTES[0]!;
  return (
    <ShellContext value={shell}>
      <div className="mx-auto flex min-h-dvh max-w-[1400px] flex-col md:flex-row">
        <aside className="border-line px-4 pt-4 md:sticky md:top-0 md:h-dvh md:w-60 md:shrink-0 md:overflow-y-auto md:border-r md:py-6">
          <div className="mb-4 flex items-center gap-2 px-3 md:mb-6">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-sm font-bold text-white" aria-hidden>
              F
            </span>
            <span className="font-semibold tracking-tight">Finanças</span>
          </div>
          <div className="mb-4 md:mb-5">
            <ScopeSwitcher tree={shell.tree} current={shell.scope} />
          </div>
          <Sidebar items={ROUTES} reviewCount={shell.reviewCount} />
          <p className="mt-6 hidden px-3 text-xs text-ink-3 md:block">Seus dados ficam guardados neste computador, criptografados.</p>
        </aside>
        <main className="min-w-0 flex-1 px-4 py-6 md:px-8">
          <Recover key={path}>
            <Page />
          </Recover>
        </main>
      </div>
    </ShellContext>
  );
}

/** Keeps a failure inside its screen, with a way to try again. */
class Recover extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: errorText(error) };
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-md py-16 text-center">
        <p className="font-medium">Esta tela não pôde ser carregada</p>
        <p className="mt-1 mb-4 text-sm text-ink-2">{this.state.error}</p>
        <Button
          onClick={() => {
            this.setState({ error: null });
            refresh();
          }}
        >
          Tentar de novo
        </Button>
      </div>
    );
  }
}
