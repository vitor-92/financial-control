# Finanças

Programa de Windows para cuidar do próprio dinheiro. Os lançamentos entram por Open Finance ou por extrato, ficam
**criptografados no seu computador** e viram orçamentos, metas, contas recorrentes e planejamento 50/30/20.

- **Seus dados ficam com você.** Banco criptografado, sem conta na nuvem, funciona sem internet.
- **Vários bancos**: tudo junto ou uma conta por vez. Importa CSV e OFX dos bancos brasileiros.
- **Backup criptografado** em pendrive, HD externo ou pasta de rede, com agenda e chave de recuperação.
- **Categorizar com IA**: "todas as saídas de R$ 2.600 são financiamento" → você vê o que muda, confirma, e a regra
  vale para as próximas. Usa o Claude Code já instalado no seu computador, com o seu login. Só o texto digitado e a
  lista de categorias são enviados.
- **Copiloto**: um servidor MCP com 17 ferramentas para perguntar ao Claude sobre os seus números.
- **Feito com agentes**: papéis, procedimentos, regras por área e travas de segurança testadas, em
  [docs/agents.md](docs/agents.md).

## Usar

Gere o instalador (abaixo) e abra `Financas_*_x64-setup.exe`. Sem certificado de assinatura, o Windows avisa que o
autor é desconhecido: **Mais informações → Executar assim mesmo**. Na primeira tela dá para conectar bancos,
importar extratos, restaurar um backup ou só conhecer com dados de exemplo.

| Quero… | Onde |
|---|---|
| Conectar bancos | Configurações → Open Finance: suas credenciais da Pluggy ou o [servidor do Finanças](docs/servidor-open-finance.md) |
| Importar extrato | Transações → Importar ou exportar extrato ([formatos](docs/extratos.md)) |
| Fazer e restaurar backup | Configurações ([guia](docs/backup.md)) |
| Trazer dados da versão web | [Passo a passo](docs/importar-da-versao-web.md) |
| Ligar o Claude aos meus dados | Configurações mostra o comando `claude mcp add` pronto |

Usando o copiloto, os lançamentos que ele consulta vão para a Anthropic, como em qualquer conversa com o Claude.

**Bancos reais de graça (uso pessoal)**: conecte-os em [meu.pluggy.ai](https://meu.pluggy.ai), ative *MeuPluggy* no
[Dashboard](https://dashboard.pluggy.ai) (Customização → Conectores → Direct Connectors) com a mesma conta e, no
app, autorize **um banco por vez**. Para testar sem banco real: Pluggy Bank, `user-ok` / `password-ok` / `123456`.

## Desenvolver

Precisa de [Rust](https://rustup.rs) (com as ferramentas C++ do Visual Studio) e Node ≥ 22.

```bash
npm ci
npm run dev                  # abre a janela com recarga da interface
npm run check                # tipos, lint, formatação, clippy e todos os testes
npm run check -- --window    # também dirige a janela de verdade, num perfil descartável
npm run desktop:build        # instalador em target/release/bundle/nsis
```

Para não misturar com os seus dados, rode com `FINANCAS_PROFILE` apontando para uma pasta nova.

```
crates/core      regras de dinheiro, puras          crates/mcp       servidor MCP
crates/app       banco, backup, sync, extratos      crates/gateway   servidor de Open Finance (Docker)
src-tauri        a janela                           ui               interface React
```

[Arquitetura](docs/architecture.md) · [Produto](docs/product.md) · [Decisões](docs/adr/) · [Nova versão](docs/release-windows.md)

## Licença
MIT
