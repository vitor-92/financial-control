# Perfil local e serviços opcionais

O Windows usa o SQLite em `%LOCALAPPDATA%\OrcaFinancas`, com interface Tauri e servidor Next em loopback. O modo web de desenvolvimento e o Docker também iniciam no modo local. Confira os caminhos, o uso da chave portátil e o agendamento no [guia Windows](windows-offline.md).

| Operação | Processamento |
|---|---|
| Contas, lançamentos, categorias, regras, orçamentos, metas e relatórios | SQLite local |
| Importação CSV e OFX e exportação CSV | [Extratos processados localmente](extratos.md) |
| Migração, backup e restauração | Perfil local e destino escolhido, com chave de recuperação para backups |
| Consulta e download de atualização | GitHub Releases, quando o pacote tem canal configurado. A instalação pede confirmação |
| Open Finance | Pluggy, somente no modo web com credenciais configuradas (`FINANCE_ENABLE_PLUGGY=false` desliga) |
| Categorização por IA | Anthropic, somente no modo web com credencial configurada (`FINANCE_ENABLE_ANTHROPIC=false` desliga) |

O modo padrão bloqueia as rotas Pluggy e o navegador fica restrito ao próprio endereço do app para requisições e imagens. Os logotipos externos ficam restritos ao seletor de bancos, quando aberto com Open Finance ativado. Ao ativar Pluggy, as operações explícitas de conectar e sincronizar consultam o provedor para obter dados autorizados. O assistente Anthropic envia a instrução e o catálogo de categorias quando acionado e exibe uma prévia antes de alterar lançamentos. O desktop ignora as configurações desses dois provedores.

O banco ativo continua no formato SQLite atual. Uma avaliação isolada no Windows com `better-sqlite3-multiple-ciphers` 13.2 confirmou que o formato criptografado exige a chave para abrir e que um snapshot pode ser lido em memória. Os caminhos ensaiados de gravação de um backup diretamente em um novo SQLite criptografado falharam com o destino Windows. Uma migração precisa provar gravação consistente, restauração por chave portátil e recuperação de falhas antes de mudar o formato do perfil existente. Os contêineres de backup continuam criptografados e a chave local de agendamento continua protegida por DPAPI. [SQLite3 Multiple Ciphers](https://utelle.github.io/SQLite3MultipleCiphers/), [migração para SQLCipher](https://www.zetetic.net/sqlcipher/encrypting-plaintext-databases/).
