import { Database, FileSpreadsheet, Landmark, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Button, ButtonLink, Card } from "@/components/ui/primitives";
import { run } from "@/lib/actions";
import { useShell } from "@/lib/backend";
import { BankPicker } from "./connect-bank-button";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

/** What a new profile shows instead of empty charts. */
export function FirstSteps() {
  const { bankConfigured } = useShell();
  const { pending, feedback, exec } = useAction();
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Step icon={<Landmark size={18} />} title="Conectar seus bancos" text="Os lançamentos entram sozinhos, por Open Finance. Sua senha nunca passa por aqui.">
        {bankConfigured ? <BankPicker /> : <ButtonLink href="/configuracoes">Configurar o Open Finance</ButtonLink>}
      </Step>
      <Step icon={<FileSpreadsheet size={18} />} title="Importar extratos" text="Crie uma conta manual e importe o CSV ou OFX que o seu banco gera.">
        <ButtonLink href="/contas">Criar conta manual</ButtonLink>
      </Step>
      <Step icon={<Database size={18} />} title="Trazer dados que você já tem" text="Restaure um backup ou importe o banco de dados da versão web.">
        <ButtonLink href="/configuracoes">Restaurar ou importar</ButtonLink>
      </Step>
      <Step icon={<Sparkles size={18} />} title="Só conhecer" text="Preenche o app com 6 meses de dados de exemplo. Dá para apagar tudo depois.">
        <Button disabled={pending} onClick={() => exec(() => run("demo_seed"))}>
          Usar dados de exemplo
        </Button>
        <Feedback feedback={feedback} />
      </Step>
    </div>
  );
}

function Step({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="flex items-center gap-2 font-semibold">
        <span className="text-brand" aria-hidden>
          {icon}
        </span>
        {title}
      </h2>
      <p className="mt-1 mb-4 text-sm text-ink-2">{text}</p>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </Card>
  );
}
