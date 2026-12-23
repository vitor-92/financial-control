import { useState } from "react";
import { ask } from "@/components/ui/ask";
import { StatusPill } from "@/components/ui/status";
import { Button, Card, CardTitle, Field, inputClass } from "@/components/ui/primitives";
import { run } from "@/lib/actions";
import type { Screens } from "@/lib/types";
import { Feedback } from "./feedback";
import { useAction } from "./use-action";

const secret = { type: "password", autoComplete: "off", spellCheck: false, className: inputClass, required: true } as const;

export function BankSettings({ bank }: { bank: Screens["settings"]["bank"] }) {
  const [mode, setMode] = useState(bank.mode ?? "gateway");
  const { pending, feedback, exec, submit } = useAction();
  return (
    <Card>
      <CardTitle hint="Traz seus lançamentos dos bancos pela Pluggy, com a sua autorização">Open Finance</CardTitle>
      <div className="mb-4">{bank.mode ? <StatusPill tone="good" label={`Configurado · ${bank.hint}`} /> : <StatusPill tone="neutral" label="Não configurado: o app funciona só com contas manuais" />}</div>
      <form className="grid grid-cols-1 gap-3" onSubmit={submit((fields) => run("bank_configure", fields))}>
        <Field label="Como conectar">
          <select name="mode" className={inputClass} value={mode} onChange={(e) => setMode(e.target.value === "direct" ? "direct" : "gateway")}>
            <option value="gateway">Pelo servidor do Finanças (código de acesso)</option>
            <option value="direct">Com a minha própria conta Pluggy</option>
          </select>
        </Field>
        {mode === "gateway" ? (
          <>
            <Field label="Endereço do servidor">
              <input name="url" type="url" placeholder="https://…" className={inputClass} required />
            </Field>
            <Field label="Código de acesso" hint="Os dados do banco passam pelo servidor, mas não ficam nele.">
              <input name="token" {...secret} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Client ID">
              <input name="clientId" autoComplete="off" spellCheck={false} className={inputClass} required />
            </Field>
            <Field label="Client Secret" hint="Vem do painel da Pluggy. Fica protegido pelo Windows neste computador e fora dos backups.">
              <input name="clientSecret" {...secret} />
            </Field>
          </>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="includeSandbox" defaultChecked={bank.includeSandbox} className="accent-[var(--brand)]" /> Mostrar instituições de teste
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? "Conferindo…" : "Conferir e salvar"}
          </Button>
          {bank.mode ? (
            <Button
              type="button"
              variant="danger"
              disabled={pending}
              onClick={async () => {
                if (await ask("Remover as credenciais deste computador? Os lançamentos já importados ficam.", "Remover")) exec(() => run("bank_clear"));
              }}
            >
              Remover
            </Button>
          ) : null}
          <Feedback feedback={feedback} />
        </div>
      </form>
    </Card>
  );
}

export function AssistantSettings({ assistant }: { assistant: Screens["settings"]["assistant"] }) {
  const [provider, setProvider] = useState(assistant.provider);
  const { pending, feedback, submit } = useAction();
  return (
    <Card>
      <CardTitle hint="Entende pedidos como “todas as saídas de R$ 2.600 são financiamento”">Assistente de categorização</CardTitle>
      <p className="mb-4 text-sm text-ink-2">Só o texto que você digita e a lista de categorias vão para o Claude. Seus lançamentos não.</p>
      <form className="grid grid-cols-1 gap-3" onSubmit={submit((fields) => run("assistant_configure", fields))}>
        <Field label="Usar">
          <select name="provider" className={inputClass} value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
            <option value="claudeCode">Claude Code instalado neste computador (sua assinatura)</option>
            <option value="api">Chave de API da Anthropic</option>
            <option value="off">Nada, deixar desligado</option>
          </select>
        </Field>
        {provider === "claudeCode" ? (
          assistant.claudeCodeFound ? (
            <StatusPill tone="good" label="Claude Code encontrado. O login é o que você já fez nele." />
          ) : (
            <StatusPill tone="warning" label="Claude Code não encontrado. Instale-o, entre com a sua conta no terminal e volte aqui." />
          )
        ) : null}
        {provider === "api" ? (
          <Field label="Chave de API" hint="Fica protegida pelo Windows neste computador e fora dos backups. O uso é cobrado na sua conta da Anthropic.">
            <input name="key" placeholder={assistant.provider === "api" ? "Já configurada. Digite outra para trocar" : "sk-ant-…"} {...secret} />
          </Field>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={pending}>
            Salvar
          </Button>
          <Feedback feedback={feedback} />
        </div>
      </form>
    </Card>
  );
}

export function CopilotSettings({ command }: { command: string | null }) {
  const [copied, setCopied] = useState(false);
  if (!command) return null;
  return (
    <Card>
      <CardTitle hint="Pergunte “quanto gastei com delivery?” no Claude Code">Copiloto (MCP)</CardTitle>
      <p className="text-sm text-ink-2">
        Rode este comando no terminal uma vez. A partir daí o Claude lê os mesmos números destas telas. <strong className="text-ink">As respostas às suas perguntas, com os lançamentos consultados, vão para a Anthropic</strong>: só ligue se
        quiser isso.
      </p>
      <code className="mt-3 block rounded-lg border border-line bg-surface-2 p-3 text-xs break-all select-all">{command}</code>
      <Button className="mt-3" onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true))}>
        {copied ? "Copiado" : "Copiar comando"}
      </Button>
    </Card>
  );
}

export function DemoSettings() {
  const { pending, feedback, exec } = useAction();
  return (
    <Card>
      <CardTitle hint="Contas e lançamentos inventados, marcados como “exemplo”">Dados de exemplo</CardTitle>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="danger"
          disabled={pending}
          onClick={async () => {
            if (await ask("Apagar os dados de exemplo? O que você lançou ou importou nas contas de exemplo continua.", "Apagar")) exec(() => run("demo_clear"));
          }}
        >
          Apagar dados de exemplo
        </Button>
        <Feedback feedback={feedback} />
      </div>
    </Card>
  );
}
