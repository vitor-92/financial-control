# Importar e exportar extratos

Na tela **Transações**, abra **Importar ou exportar extrato**. Selecione uma conta manual visível para importar ou qualquer conta visível para exportar. O arquivo fica no computador e é lido pelo servidor local. Uma importação válida grava os lançamentos juntos. O saldo cadastrado da conta permanece separado dos movimentos. Os lançamentos novos passam pelas suas regras de categorização, e só os que continuarem incertos vão para a caixa de revisão.

O CSV pode usar ponto e vírgula, vírgula ou tabulação. A data pode ser `AAAA-MM-DD` ou `DD/MM/AAAA`, e o valor pode vir como `1.234,56` ou `1234.56`. O cabeçalho é procurado nas primeiras 20 linhas, porque os bancos imprimem conta e período antes da tabela, e aceita nomes comuns como "Data Lançamento", "Histórico" e "Identificador". Se um valor puder ser lido de duas formas, a importação para e avisa. As compras da fatura de cartão no formato `date,title,amount` entram como saída. Use aspas para células que contêm separador, quebra de linha ou, no CSV separado por vírgula, valores como `"12,05"`. A moeda vem da conta selecionada. Exemplo com dados fictícios:

```csv
data;descricao;valor;id;notas
2026-12-01;Mercado;-12,05;compra-1;Compra fictícia
2026-12-02;Receita;100,00;receita-1;
```

São obrigatórias as colunas de data, descrição e valor. `id` e `notas` são opcionais. O id estável identifica o movimento dentro da conta escolhida. Sem id, a identidade combina campos do lançamento e ocorrência da mesma linha, permitindo dois movimentos idênticos num mesmo extrato. Use os ids para extratos sobrepostos que tenham movimentos idênticos.

O OFX aceita um extrato bancário ou de cartão por arquivo, com moeda, data e identificador FITID. O número da conta de origem e o FITID evitam duplicação mesmo que o extrato seja reenviado com ordem diferente. A moeda precisa coincidir com a conta de destino. Os dois formatos aceitam até 10 MiB e 20 mil lançamentos por arquivo. Datas inválidas, valores com fração de centavo e vínculos inválidos interrompem a operação sem gravar parte do arquivo.

**Baixar lançamentos CSV** exporta os movimentos da conta no formato versionado do aplicativo. Na reimportação, o CSV preserva IDs de lançamentos, campos, revisão e vínculos com categorias existentes. A conta de destino é escolhida no formulário. Use o backup criptografado para transferir o perfil completo com contas, categorias, saldos, metas, regras e histórico. O CSV exportado contém dados financeiros em texto claro.

Um CSV exportado acima do limite de 10 MiB ou 20 mil lançamentos pode ser usado em planilhas. Para recuperar volumes maiores no aplicativo, use o backup do perfil.

Para verificar, importe os arquivos de teste duas vezes e compare os IDs, centavos e a contagem. Repita com o navegador fechado para conexões externas ou com a máquina desconectada. Execute `npm test -- src/server/statement-transfer.test.ts src/test/desktop-backup.test.ts`.

O fluxo também foi validado no WebView2 do Windows com um perfil fictício e requisições da página restritas ao loopback. O teste importou CSV e OFX, repetiu o CSV, conferiu os dois registros no download e reabriu o perfil. A migração foi exercitada com um banco fictício anterior ao suporte de extratos.
