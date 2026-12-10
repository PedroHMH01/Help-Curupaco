# Help Gojo

Extensão para consultar informações de cadastro e faturas recentes da Next Fit a partir de uma conversa no WhatsApp Web.

## Recursos

- Botão flutuante **HG**, com posição ajustável por arraste; o painel acompanha o ícone e também pode ser movido pelo cabeçalho, redimensionado pelas bordas e cantos e ter as preferências salvas localmente no navegador.
- Alternância entre tema claro e escuro, com preferência salva no navegador.
- Aba **Agenda** com autenticação Google e visualização diária das agendas disponíveis. Eventos com os campos `Agendado por ::` e `Link Hubspot ::` mostram essas informações; ao clicar em **Abrir no HubSpot**, o registro é aberto normalmente em uma nova aba.
- Aba **CSM** com busca de cadastro por telefone ou e-mail, links para o Painel ADM e o sistema web acima do resumo, nome da tabela de preço atual no cabeçalho e visualização de data de fidelidade, próxima fatura, proprietários, contratos e observações.
- A última aba usada é salva no perfil do navegador e restaurada ao reabrir o painel.
- Identificação automática do telefone no cabeçalho ou no painel de informações do contato ("Recado e número de telefone") ao trocar de conversa; se o painel for aberto pela extensão, ele permanece aberto após a leitura.
- Busca manual de cadastro por telefone com DDD ou por e-mail nas abas CSM e SDR.
- Resumo em indicadores separados para mensalidade, Fit, modelo de operação, existência de add-ons, situação de risco e clientes ativos.
- Resumo compacto do Next Fit Pay com status de uso, saldo disponível, saldo futuro, recuperação pela inteligência de cobrança e recebimentos por método no último mês fechado.
- Indicadores mensais de ticket médio, clientes em risco, churn e lifetime (LT).
- O lifetime é exibido em meses e dias, convertendo a fração decimal do mês com base em 30 dias e arredondando os dias para baixo.
- Criação de observações **Contato inicial** e **Sem sucesso** no cadastro Next Fit (tipo API `5`), com **Contato inicial** como opção padrão; a aba SDR também oferece essa ação.
- Consulta das 3 faturas mais recentes, além de tempo desde `DataCriacao`, modalidade, multiunidade, ativação e treinamento.

A aba **SDR** consulta a fidelidade por `Cadastro/RecuperarResumo`, faturas por `CadastroFatura/Listar`, proprietários por `CadastroDono/Listar`, contratos por `CadastroContrato/Listar` e observações por `CadastroObservacao/Listar`. Ela mostra diretamente as observações dos últimos seis meses, mantém as anteriores em uma lista expansível e oferece atalhos para o Painel ADM e o sistema web abaixo dos dados do proprietário. Se uma consulta falhar, o painel informa o erro daquela seção sem ocultar os demais dados.

O Fit é calculado pela contagem de alunos ativos: Fit 1 (0–50), Fit 2 (51–200), Fit 3 (201–300), Fit 4 (301–500), Fit 5 (501–800) e Fit 6 (801–999.999.999). Quando há fatura, usa-se a média de ativos da fatura mais recente; sem faturas, usa-se a contagem atual do cadastro. “Mensalidade” consulta a faixa correspondente em `CadastroTabelaPreco`, filtrando pelo cadastro e incluindo `TabelaPrecoPlano`; o valor exibido considera `PercDesconto` sobre o valor original e, se a tabela, a faixa ou o desconto não estiver disponível, o painel informa que o preço está indisponível, sem recorrer a valores fixos. O histórico apresenta até três faturas recentes da conta selecionada, consultadas em `CadastroFatura/Listar` por `CodigoCadastro` e ordenadas por `MesAno`. “Em risco” reflete o campo de atenção do ambiente; o valor da fatura não confirma separadamente se ela foi liquidada.

## Instalação e configuração

1. Abra `chrome://extensions` em um navegador Chromium.
2. Ative **Modo do desenvolvedor** e selecione **Carregar sem compactação**.
3. Escolha a pasta da extensão e abra `https://web.whatsapp.com/`.
4. No Help Gojo, conecte-se com seu e-mail, senha e código de acesso da Next Fit. Na primeira conexão, permita o acesso aos domínios da API Next Fit.
5. Na primeira utilização da aba **Agenda**, entre com sua conta Google e autorize o acesso somente para leitura ao Google Calendar. A credencial OAuth da extensão deve estar configurada no Google Cloud.
6. Se o número não estiver visível no cabeçalho da conversa, informe-o manualmente no painel.

As credenciais ficam salvas localmente no perfil do navegador para preencher o formulário em acessos futuros; não são criptografadas pela extensão. Proteja o acesso ao perfil do navegador. A sessão de acesso à Next Fit é temporária e requer nova conexão após a mudança do dia local.

### Configurar o acesso Google Calendar

No Google Cloud, habilite a **Google Calendar API**, configure a tela de consentimento e crie um cliente OAuth do tipo **Chrome Extension** usando o ID `aifmfghjjckfldeppodbnececbdjnlle`. Esse ID fica fixo pelo campo `key` do manifesto e será igual nas cópias carregadas sem compactação. Atualize `oauth2.client_id` no `manifest.json` com o Client ID desse novo cliente; não é necessário criar ou armazenar um Client Secret na extensão.

Enquanto o app OAuth estiver em modo de teste, somente as contas cadastradas como usuárias de teste poderão autenticar. Para permitir o uso por qualquer conta Google, configure o público como externo, publique o app e conclua a verificação exigida pelo Google para os escopos do Calendar.

Para atualizar a extensão após alterações, recarregue-a em `chrome://extensions` e atualize a aba do WhatsApp Web.
