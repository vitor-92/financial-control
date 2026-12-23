# Finanças no Windows

## Abrir e migrar

Na raiz, no Windows com Node.js 22 ou superior e dependências instaladas, execute `npm run desktop:package`. O comando imprime a pasta `dist/financas-windows-*`, que inclui Node, dependências nativas, interface Next e migrações. Abra `Financas.cmd` nessa pasta. O servidor escuta em `127.0.0.1` e abre o navegador padrão. Mantenha a janela de comando aberta enquanto usa o aplicativo. Para encerrar, pressione Ctrl+C nessa janela.

O perfil padrão fica em `%LOCALAPPDATA%\OrcaFinancas`. Os comandos abaixo rodam na pasta impressa, em PowerShell. Use uma pasta de teste explícita com `-Profile` quando estiver validando. Para importar o SQLite do projeto, feche o desktop e indique um perfil vazio. Preserve o banco de origem e quaisquer arquivos WAL ao transferi-lo de outra máquina. Para gerar uma imagem consistente com o app legado aberto, rode a importação na máquina que tem o banco original.

Se você usa o app pelo Docker, seus dados estão no volume `finance-data`, **não** em `data\finance.db` (esse arquivo só é usado por `npm run dev` e pode conter apenas a demonstração). Gere antes uma cópia consistente do volume, na raiz do projeto:

```powershell
docker compose exec app node -e "new (require('better-sqlite3'))('/app/data/finance.db').exec(`"VACUUM INTO '/app/data/para-desktop.db'`")"
docker compose cp app:/app/data/para-desktop.db "$env:USERPROFILE\para-desktop.db"
```

```powershell
.\Financas.ps1 Migrate -File "$env:USERPROFILE\para-desktop.db"
.\Financas.ps1 Open
```

Em **Contas**, adicione uma conta manual e informe seu saldo. Em **Transações**, abra **Lançamento manual** e adicione uma receita ou despesa. Os relatórios usam os centavos e categorias gravados. O saldo cadastrado e o total dos movimentos seguem as regras existentes. A base mantém contas, lançamentos, categorias, vínculos, orçamento, regras, metas, ajustes e histórico de sincronização. O esquema atual não tem anexos. A importação e exportação integrais usam SQLite legado ou o contêiner de backup criptografado. Para importar CSV ou OFX e baixar um CSV da conta, consulte [importar e exportar extratos](extratos.md).

## Backup, agenda e recuperação

Crie uma chave e guarde-a em local separado das cópias. `SaveKey` pede a mesma chave e grava somente a versão protegida pela DPAPI do usuário Windows atual. `Backup -PromptKey` permite usar a chave somente para aquela execução. `Restore` e `Verify` pedem a chave portátil. Use a chave original para abrir cópias antigas.

```powershell
.\Financas.ps1 NewKey
.\Financas.ps1 SaveKey
.\Financas.ps1 Backup -Destination 'D:\Backups\Financas'
.\Financas.ps1 Backup -Destination '\\servidor\pasta\financas'
.\Financas.ps1 Schedule -Destination '\\servidor\pasta\financas' -DailyAt '19:00'
.\Financas.ps1 Status
```

O destino deve existir. O Windows fornece acesso ao volume removível ou ao SMB com as permissões da sessão. Use caminho UNC para o NAS. A tarefa diária usa a conta Windows atual e roda enquanto ela estiver conectada. O Agendador de Tarefas mostra o resultado da última execução. `Status` mostra o caminho e o horário da última cópia verificada no momento da gravação. Use `Verify` para verificar a presença e integridade de uma cópia mais tarde. As cópias anteriores permanecem até que sejam removidas pelo usuário.

Para recuperar em outro PC, leve a pasta portátil e o arquivo `.orcabackup`. Com o aplicativo fechado, verifique a cópia e restaure. O destino padrão é o perfil local e pode ser substituído explicitamente com `-Replace`. Para ensaiar a restauração, use um perfil vazio.

```powershell
.\Financas.ps1 Verify -File 'D:\Backups\Financas\financas-EXEMPLO.orcabackup'
.\Financas.ps1 Restore -File 'D:\Backups\Financas\financas-EXEMPLO.orcabackup' -Profile 'C:\Teste\Financas'
.\Financas.ps1 Open -Profile 'C:\Teste\Financas'
```

O formato v1 contém uma imagem consistente do SQLite de até 256 MiB, protegida por AES-256-GCM com um nonce aleatório por arquivo. A verificação autentica o contêiner, confere integridade SQLite, vínculos, histórico e esquema de migração antes de tocar no destino. A gravação cria um arquivo parcial criptografado, sincroniza e verifica o resultado antes da renomeação no próprio destino. A restauração usa a API de backup transacional do SQLite. Uma desconexão pode deixar um arquivo parcial criptografado. Essas operações dispensam rede externa, conta remota e assinatura ativa. [API de backup SQLite](https://www.sqlite.org/backup.html), [Formato em memória do SQLite](https://www.sqlite.org/c3ref/deserialize.html), [DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata).

## Decisões e etapas abertas

- **Banco no disco.** O pacote reutiliza `better-sqlite3`, Drizzle, WAL e o formato local existente. O SQLite ativo ainda fica em texto claro no perfil do Windows. O BitLocker pode proteger o volume quando configurado. Para criptografia no banco, valide SQLCipher com addon Windows empacotado, compatibilidade Drizzle e migração transacional para arquivo separado. Proteja a chave local com DPAPI e teste recuperação, rollback, WAL e atualizações. [Design do SQLCipher](https://www.zetetic.net/sqlcipher/design/).
- **Serviços opcionais.** O desktop usa perfil sem credenciais Pluggy e Anthropic e bloqueia a API Pluggy e conexões externas da interface. O modo web anterior mantém Open Finance e o assistente Anthropic. Open Finance consulta o Pluggy para conexão e leitura de dados autorizados. O assistente envia a instrução digitada e o catálogo de categorias à Anthropic quando acionado. Serviços futuros devem informar o provedor e os campos antes de enviar, processar somente os campos necessários e evitar persistência de conteúdo financeiro em banco, logs, filas, caches, temporários ou relatórios de erro.
- **Licença e atualização.** O pacote atual é portátil e não consulta licença. Planeje um comprovante de licença assinado e verificado localmente para recursos pagos, mantendo os dados locais acessíveis, editáveis, exportáveis e restauráveis quando a licença vencer ou o servidor cair. Planeje instalador Windows e atualização com Authenticode, verificação antes da execução, backup pré-migração e teste de atualização e rollback em máquina limpa. [Assinatura com SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/using-signtool-to-sign-a-file).
- **Backup gerenciado.** Se implementado, aceite somente o contêiner criptografado já produzido no PC. A recuperação usa a chave portátil do usuário. Priorize recuperação por versão, retenção contra exclusão acidental e testes de restauração. Decida redundância entre provedores após definir o prazo máximo de perda de dados e o prazo de recuperação.
- **IA opcional.** A interpretação de categorias existente já separa o plano da aplicação. Uma futura integração por CLI pode usar o mesmo contrato, com execução da instalação oficial autenticada pelo usuário, dados reduzidos ou anonimizados, prévia do envio e confirmação das alterações. Mantenha cálculos em código determinístico. Revise termos de distribuição e serviço antes de oferecer qualquer integração comercial. [Termos do Claude Code](https://code.claude.com/docs/en/legal-and-compliance), [licença do código do Codex CLI](https://github.com/openai/codex/blob/main/LICENSE).

## Verificação

- **Checagens do repositório.** `npm run check` cobriu TypeScript, ESLint e 180 testes em 20 arquivos. `git diff --check` conferiu o diff.
- **Protótipo Windows.** `npm run desktop:package` gerou uma pasta portátil para a arquitetura do Node do host. No Edge, com requisições da página fora do loopback bloqueadas, foi possível criar uma conta fictícia com saldo de R$ 264,59 e um lançamento de R$ 12,05, reiniciar e consultar o lançamento. A API Pluggy e o acesso com Host alheio foram recusados no perfil offline.
- **Backup e recuperação.** Em teste automatizado, a restauração em perfil novo conservou o saldo, o lançamento, IDs e vínculos. Também foram testados WAL, chave errada, alterações no contêiner, formato desconhecido, destino ausente, UNC indisponível, escrita parcial, substituição explícita e migração de checkouts com terminadores diferentes. No Windows de desenvolvimento, a tarefa fictícia foi disparada pelo Agendador de Tarefas e gerou outra cópia, com resultado 0. O Edge confirmou os dados reabertos após recuperar a cópia em um perfil vazio.
- **Distribuição.** Falta validar em uma instalação limpa de Windows e em outro PC. Faltam também o teste de unplug físico, um NAS/SMB real, criptografia do banco ativo, instalador assinado e atualização assinada. Antes de distribuir, verifique também o runtime nativo em Windows limpo e inclua os avisos de licença do Node.js e das dependências. O teste de rede bloqueou requisições externas da página e não simulou uma máquina fisicamente desconectada.

## Aplicativo Tauri e atualizações

Para gerar o aplicativo de desktop em Windows x64, use Node compatível com a arquitetura do Rust, toolchain MSVC, Windows SDK e `npm ci`. Execute `npm run desktop:tauri`. O executável de desenvolvimento fica em `src-tauri/target/release/orca-financas.exe` e usa a pasta `sidecar` ao lado. O instalador NSIS fica em `src-tauri/target/release/bundle/nsis`. O aplicativo usa WebView2 e mantém o perfil em `%LOCALAPPDATA%\OrcaFinancas`. A janela gerencia o servidor local, e seus comandos de atualização são implementados no processo Rust. A interface financeira mantém o fluxo offline. O instalador padrão pode precisar baixar o WebView2 quando o runtime não estiver presente.

Para testar com dados isolados, execute `orca-financas.exe --profile C:\Teste\OrcaFinancas` e feche a janela para encerrar o servidor. Feche o desktop antes de restaurar. As ferramentas de manutenção ficam em `sidecar\Financas.ps1` e operam sobre o mesmo perfil da interface Tauri.

No menu **Atualização**, **Buscar atualização** consulta o canal manualmente. A caixa **Avisar ao iniciar** decide se haverá pergunta de instalação na abertura e é persistida no perfil. Ainda é feita uma consulta ao canal para indicar **Atualização disponível** no menu. A opção **Não** mantém a versão atual e o indicador disponível para reabrir a decisão. **Sim** baixa e instala após a validação criptográfica. Falhas de rede ou verificação não bloqueiam o perfil.

O canal padrão é [GitHub Releases deste repositório](https://github.com/vitor-92/financial-control/releases/latest/download/latest.json). Builds de desenvolvimento sem `FINANCE_UPDATE_PUBLIC_KEY` mantêm o updater desativado. Para um build de release, configure o conteúdo da chave pública em `FINANCE_UPDATE_PUBLIC_KEY`, a chave privada em `TAURI_SIGNING_PRIVATE_KEY` apenas no ambiente protegido da release e o aviso do Node na variável `FINANCE_NODE_LICENSE_FILE` quando ele não estiver ao lado do Node. `FINANCE_UPDATE_ENDPOINT` pode apontar para outro manifesto HTTPS. Use o artefato `*-setup.exe` e seu `.sig` gerado pelo Tauri. O aplicativo exige que a assinatura de atualização cubra o instalador e a versão anunciada. O certificado Authenticode do Windows é uma etapa separada. [Updater do Tauri](https://v2.tauri.app/plugin/updater/), [Instalador Windows](https://v2.tauri.app/distribute/windows-installer/).

O manifesto estático contém uma versão SemVer, uma URL HTTPS do instalador publicado e o conteúdo textual do respectivo `.sig` em `platforms.windows-x86_64`. Mantenha as versões publicadas imutáveis. O GitHub recebe apenas o pedido de manifesto ou instalador. Os lançamentos e backups locais permanecem no perfil.

Veja o [guia de release Windows](release-windows.md) para gerar um rascunho versionado no GitHub.

No Windows de desenvolvimento, o executável Tauri e a instalação NSIS temporária passaram pelo fluxo de conta e lançamento fictícios no WebView2, reabertura do perfil, persistência do aviso e encerramento do processo Node ao fechar. O PowerShell recusou abrir uma migração sobre o perfil em uso. O instalador de teste foi assinado com chave descartável. A verificação local aceitou o artefato, conferiu a versão vinculada e recusou uma cópia com bytes alterados. O GitHub não recebeu uma release de teste. Falta exercer download, consentimento e instalação de uma atualização publicada, e repetir em um Windows limpo.
