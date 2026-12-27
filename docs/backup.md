# Backup e recuperação

Tudo em **Configurações**. Os arquivos são criptografados e podem ficar num pendrive, HD externo, pasta de rede
(`\\servidor\pasta`) ou pasta sincronizada.

- **Chave de recuperação**: a única forma de abrir um backup em outro computador. **Salvar kit** grava um texto
  para imprimir. Guarde longe dos backups. Ninguém recupera essa chave por você.
- **Agenda**: escolha a pasta e a frequência. O app confere ao abrir e de hora em hora enquanto está aberto; com
  ele fechado, não há cópia. Pendrive desconectado: tenta de novo depois. Ficam as cópias mais recentes
  **desta chave**: vários computadores podem usar a mesma pasta sem que um apague as cópias do outro.
- **Restaurar**: **Abrir backup** mostra o que há no arquivo antes de mudar qualquer coisa. Em outro computador ele
  pede a chave, que passa a ser a chave dele também. O estado atual é guardado antes de ser substituído.
- **Chave do Windows perdida** (outro usuário, Windows reinstalado): o app explica, guarda os arquivos antigos à
  parte e deixa começar vazio para restaurar. Banco, assistente e agenda de backup precisam ser configurados de novo.

Desinstalar o programa não apaga os dados: eles ficam em `%LOCALAPPDATA%\FinancasDados`.
