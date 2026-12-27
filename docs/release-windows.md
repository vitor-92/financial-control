# Release Windows

Peça **“criar uma nova release”** para acionar a [skill de release](../.claude/skills/release-windows/SKILL.md). Ela compara a mudança desde a última versão e escolhe o incremento de acordo com a compatibilidade. Para acionar diretamente no GitHub, execute **Actions → Preparar release Windows → Run workflow** no branch padrão com `auto`. O modo automático usa as mensagens dos commits, e o campo de incremento também aceita `patch`, `minor` ou `major`.

A primeira release usa a versão inicial do Tauri. Depois, a versão é calculada usando a maior tag estável `app-vMAJOR.MINOR.PATCH`. `feat` sobe `minor`, `!` no cabeçalho ou `BREAKING CHANGE:` sobe `major`, e as demais mudanças sobem `patch`. O workflow aplica a versão ao build e prepara um rascunho com o instalador, a assinatura Tauri e `latest.json`. Ao publicar o rascunho como versão estável mais recente, o manifesto passa a ser servido em `https://github.com/vitor-92/financial-control/releases/latest/download/latest.json`. [Fluxo manual do GitHub](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow), [updater do Tauri](https://v2.tauri.app/plugin/updater/).

O app instalado consulta esse endereço pelo menu **Atualização**, pergunta antes de instalar e guarda uma cópia dos
dados antes. Um build local (`npm run desktop:build` sem chave) sai com a atualização desligada.

## Configuração inicial

Gere um par de chaves fora do repositório e mantenha uma cópia de recuperação da chave privada. O conteúdo do arquivo público vai na variável de Actions `FINANCE_UPDATE_PUBLIC_KEY`. O conteúdo privado vai no secret `TAURI_SIGNING_PRIVATE_KEY`. Configure o secret `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` se a chave tiver senha. Mantenha o mesmo par nas releases seguintes para que as instalações anteriores consigam verificar a atualização.

A chave privada só chega ao job `assinar`, que recebe o instalador pronto. O job `compilar`, que executa código de todas as dependências, não tem a chave nem permissão de escrita (`contents: write` existe apenas no outro). As ações de terceiros ficam presas ao commit exato. Instale e teste o candidato antes de publicar. A assinatura Tauri é verificada pelo atualizador, e a assinatura Authenticode do Windows exige configuração própria. [Chaves de assinatura Tauri](https://v2.tauri.app/plugin/updater/#signing-updates).

Se a execução falhar durante o upload, confira os arquivos do rascunho. Para reconstruí-lo, remova apenas o rascunho incompleto e rode o workflow novamente para o mesmo commit e incremento. O workflow recusa versões que já têm um rascunho ou uma release correspondente.
