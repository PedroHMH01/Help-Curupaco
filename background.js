chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.runtime.openOptionsPage();
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'open-help-curupaco-settings') {
    chrome.runtime.openOptionsPage();
  }
});

const OBSERVATIONS_CONFIG_KEY = 'helpCurupacoSupabaseConfig';
const FRESHWORKS_DOMAIN = 'sistemanextfit.myfreshworks.com';
const OBSERVATIONS_TABLE = 'conversation_observations';

function isFreshworksSender(sender) {
  try {
    return new URL(sender.url).hostname === FRESHWORKS_DOMAIN;
  } catch {
    return false;
  }
}

function validateObservationConfig(config) {
  if (!config || typeof config.url !== 'string' || typeof config.anonKey !== 'string') {
    throw new Error('Configure a URL e a chave pública do Supabase nas opções da extensão.');
  }

  const projectUrl = new URL(config.url);
  if (
    projectUrl.protocol !== 'https:' ||
    !/^[a-z0-9-]+\.supabase\.co$/i.test(projectUrl.hostname) ||
    projectUrl.pathname !== '/'
  ) {
    throw new Error('A URL configurada não é um projeto Supabase válido.');
  }
  const anonKey = config.anonKey.trim();
  let usesPrivilegedKey = /service_role|^sb_secret_/i.test(anonKey);
  const encodedPayload = anonKey.split('.')[1];
  if (!usesPrivilegedKey && encodedPayload) {
    try {
      const base64 = encodedPayload.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
      const payload = JSON.parse(decoded);
      usesPrivilegedKey = payload.role === 'service_role';
    } catch {
      usesPrivilegedKey = false;
    }
  }
  if (!anonKey || usesPrivilegedKey) {
    throw new Error('Use somente a chave pública anon/publishable; nunca use service_role.');
  }

  return { projectUrl: projectUrl.origin, anonKey };
}

function validateConversationId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(value)) {
    throw new Error('Não foi possível identificar a conversa atual.');
  }
  return value;
}

async function requestObservationApi(message) {
  const values = await chrome.storage.local.get(OBSERVATIONS_CONFIG_KEY);
  const { projectUrl, anonKey } = validateObservationConfig(
    values[OBSERVATIONS_CONFIG_KEY]
  );
  const conversationId = validateConversationId(message.conversationId);
  const url = new URL(`/rest/v1/${OBSERVATIONS_TABLE}`, projectUrl);
  url.searchParams.set('select', 'id,conversation_id,agent_name,observation,created_at');
  const headers = { apikey: anonKey };
  if (anonKey.startsWith('eyJ')) {
    headers.Authorization = 'Bearer ' + anonKey;
  }
  let response;
  if (message.type === 'help-curupaco:observations:list') {
    url.searchParams.set('freshworks_domain', `eq.${FRESHWORKS_DOMAIN}`);
    url.searchParams.set('conversation_id', `eq.${conversationId}`);
    url.searchParams.set('order', 'created_at.asc,id.asc');
    response = await fetch(url, { headers });
  } else if (message.type === 'help-curupaco:observations:add') {
    const agentName = typeof message.agentName === 'string'
      ? message.agentName.trim().slice(0, 120)
      : '';
    const observation = typeof message.observation === 'string'
      ? message.observation.trim()
      : '';
    if (!agentName) throw new Error('N?o foi poss?vel identificar o agente no Freshworks.');
    if (!observation || observation.length > 3000) {
      throw new Error('A observa??o deve ter entre 1 e 3000 caracteres.');
    }

    response = await fetch(url, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      },
      body: JSON.stringify({
        freshworks_domain: FRESHWORKS_DOMAIN,
        conversation_id: conversationId,
        agent_name: agentName,
        observation
      })
    });
  } else {
    throw new Error('Opera??o de observa??es n?o reconhecida.');
  }

  if (!response.ok) {
    const details = (await response.text()).slice(0, 500);
    throw new Error(`Supabase respondeu ${response.status}: ${details || response.statusText}`);
  }
  return response.json();
}

const NEXTFIT_SESSION_KEY = 'helpCurupacoNextfitSession';
const NEXTFIT_SUPPORT_KEY = 'helpCurupacoNextfitSupport';
const NEXTFIT_OBSERVATION_FORM_KEY = 'helpCurupacoNextfitObservationForm';
const NEXTFIT_OBSERVATION_TYPES = Object.freeze({ Perda: 5, Ganha: 5, 'Contato inicial': 5 });
const NEXTFIT_EMAIL_KEY = 'helpCurupacoNextfitAgentEmail';
const NEXTFIT_ADM_API = 'https://apiadm.nextfit.com.br/api';
const NEXTFIT_API = 'https://api.nextfit.com.br/api';

function isExtensionPage(sender) {
  return sender.id === chrome.runtime.id &&
    typeof sender.url === 'string' &&
    sender.url.startsWith(`chrome-extension://${chrome.runtime.id}/`);
}

function assertNextfitMessage(message, sender) {
  if (!isExtensionPage(sender)) {
    throw new Error('Esta operação só pode ser iniciada pela interface da extensão.');
  }
  if (typeof message.type !== 'string' || !message.type.startsWith('help-curupaco:nextfit:')) {
    throw new Error('Operação Next Fit inválida.');
  }
}

function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function getNextfitSession() {
  const result = await chrome.storage.session.get(NEXTFIT_SESSION_KEY);
  const session = result[NEXTFIT_SESSION_KEY];
  if (!session) return null;
  if (session.authenticatedOn !== getLocalDateKey()) {
    await chrome.storage.session.remove([NEXTFIT_SESSION_KEY, NEXTFIT_SUPPORT_KEY]);
    return null;
  }
  return session;
}

async function saveNextfitSession(session) {
  await chrome.storage.session.set({ [NEXTFIT_SESSION_KEY]: session });
}

function nextfitErrorMessage(result) {
  const candidates = [
    result?.Message,
    result?.message,
    result?.Mensagem,
    result?.mensagem,
    result?.Error,
    result?.error
  ];
  const message = candidates.find(value => typeof value === 'string' && value.trim());
  if (message) return message.trim().slice(0, 400);
  if (Array.isArray(result?.Errors)) {
    const errors = result.Errors
      .map(error => typeof error === 'string' ? error : error?.Message || error?.message)
      .filter(value => typeof value === 'string' && value.trim());
    if (errors.length) return errors.join(' ').slice(0, 400);
  }
  return '';
}

async function nextfitJson(response, message) {
  if (!response.ok) {
    const errors = {
      400: 'A Next Fit recusou os dados enviados. Confira os campos.',
      401: 'A sessão da Next Fit expirou ou não tem acesso a esta unidade.',
      403: 'A conta não tem permissão para esta operação.',
      404: 'O recurso solicitado não foi encontrado.',
      409: 'A Next Fit detectou um conflito nos dados.',
      422: 'A Next Fit não aceitou um ou mais campos.',
      429: 'Muitas solicitações. Aguarde um momento e tente novamente.'
    };
    const fallback = errors[response.status] || `${message} (HTTP ${response.status}).`;
    let detail = '';
    try {
      detail = nextfitErrorMessage(await response.clone().json());
    } catch (error) {
      if (error?.name !== 'SyntaxError') throw error;
    }
    throw new Error(detail ? `${fallback} Detalhe: ${detail}` : fallback);
  }
  try {
    return await response.json();
  } catch {
    throw new Error('A Next Fit retornou uma resposta inválida.');
  }
}

async function refreshNextfitAgentSession(session) {
  if (!session?.refreshToken) {
    throw new Error('A sessão da Next Fit expirou. Entre novamente.');
  }
  const response = await fetch(`${NEXTFIT_ADM_API}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken
    })
  });
  if (!response.ok) {
    await chrome.storage.session.remove([NEXTFIT_SESSION_KEY, NEXTFIT_SUPPORT_KEY]);
    throw new Error('A sessão da Next Fit expirou. Entre novamente.');
  }
  const tokens = await nextfitJson(response, 'Não foi possível renovar a sessão');
  const refreshed = {
    ...session,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || session.refreshToken,
    expiresAt: Date.now() + Number(tokens.expires_in || 0) * 1000
  };
  await saveNextfitSession(refreshed);
  return refreshed;
}

async function getAgentAccessToken() {
  let session = await getNextfitSession();
  if (!session?.accessToken) throw new Error('Conecte-se à sua conta Next Fit primeiro.');
  if (session.expiresAt && session.expiresAt <= Date.now() + 30000) {
    session = await refreshNextfitAgentSession(session);
  }
  return session.accessToken;
}

async function requestAgentApi(url, options = {}) {
  let token = await getAgentAccessToken();
  const init = {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: 'Bearer ' + token,
      ...(options.unitCode ? { 'codigo-unidade': String(options.unitCode) } : {})
    }
  };
  delete init.unitCode;
  let response = await fetch(url, init);
  if (response.status === 401) {
    const session = await refreshNextfitAgentSession(await getNextfitSession());
    token = session.accessToken;
    response = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: 'Bearer ' + token }
    });
  }
  return response;
}

async function requestSupportApi(url, options = {}) {
  const stored = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  let support = stored[NEXTFIT_SUPPORT_KEY];
  if (!support?.unitCode) {
    throw new Error('Selecione uma base para iniciar o acesso de suporte.');
  }
  if (!support.accessToken) {
    const cadastroId = Number(support.cadastroId);
    let masterUserId = Number(support.masterUserId);
    if (!Number.isSafeInteger(cadastroId) || cadastroId <= 0) {
      throw new Error('Selecione novamente a base antes de acessar o sistema.');
    }
    if (!Number.isSafeInteger(masterUserId) || masterUserId <= 0) {
      const users = await getNextfitUsers(cadastroId);
      masterUserId = Number(selectSupportMaster(users)?.Id);
      if (!Number.isSafeInteger(masterUserId) || masterUserId <= 0) {
        throw new Error('N?o h? usu?rio ativo na base para iniciar o acesso de suporte.');
      }
    }
    support = await renewSupportAccess({ ...support, cadastroId, masterUserId });
  }
  const init = {
    ...options,
    headers: {
      ...(options.headers || {}),
      Authorization: 'Bearer ' + support.accessToken,
      'codigo-unidade': String(support.unitCode)
    }
  };
  let response = await fetch(url, init);
  if (response.status === 401) {
    const refreshed = await renewSupportAccess(support);
    response = await fetch(url, {
      ...init,
      headers: { ...init.headers, Authorization: 'Bearer ' + refreshed.accessToken }
    });
  }
  return response;
}

async function createNextfitSupportAccess(support) {
  const response = await requestAgentApi(`${NEXTFIT_ADM_API}/AcessoSuporte`, {
    method: 'POST',
    unitCode: support.unitCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      CodigoCadastro: support.cadastroId,
      CodigoUsuario: support.masterUserId,
      Ticket: null,
      Categoria: 5,
      Descricao: 'Analise de dados para a reunião de expansão atravez do Help Gojo.'
    })
  });
  const result = await nextfitJson(response, 'Não foi possível registrar o acesso de suporte');
  const access = apiContent(result, 'A Next Fit não confirmou o registro do acesso de suporte.');
  if (!access?.CodigoCurto) throw new Error('A Next Fit não retornou o código do acesso de suporte.');
  return access;
}

async function redeemNextfitSupportAccess(support, accessCode) {
  const response = await fetch(`${NEXTFIT_API}/token/AcessoSuporte/Resgatar`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'codigo-unidade': String(support.unitCode),
      'front-version': '1.1.5'
    },
    body: JSON.stringify({ Codigo: accessCode, Plataforma: 1 })
  });
  const tokens = await nextfitJson(response, 'Não foi possível resgatar o acesso de suporte');
  if (!tokens?.access_token) throw new Error('A Next Fit não retornou o token do acesso de suporte.');
  const renewed = {
    ...support,
    accessCode,
    accessToken: tokens.access_token
  };
  await chrome.storage.session.set({ [NEXTFIT_SUPPORT_KEY]: renewed });
  return renewed;
}

async function renewSupportAccess(support) {
  const access = await createNextfitSupportAccess(support);
  return redeemNextfitSupportAccess(support, access.CodigoCurto);
}

function apiContent(result, message) {
  if (!result || result.Success === false) {
    const detail = nextfitErrorMessage(result);
    throw new Error(detail ? `${message} ${detail}` : message);
  }
  return result.Content;
}

function pickApiValue(source, ...paths) {
  for (const path of paths) {
    if (typeof path !== 'string' || !path.trim()) continue;
    let current = source;
    for (const segment of path.split('.')) {
      if (current === null || current === undefined || typeof current !== 'object' || !(segment in current)) {
        current = undefined;
        break;
      }
      current = current[segment];
    }
    if (current !== undefined && current !== null && current !== '') return current;
  }
  return undefined;
}

function deepFindValue(source, aliases) {
  if (!source || typeof source !== 'object') return undefined;
  const normalizedAliases = aliases.map(alias => String(alias).toLowerCase());
  const queue = [source];
  while (queue.length) {
    const current = queue.pop();
    if (Array.isArray(current)) {
      for (const item of current) queue.push(item);
      continue;
    }
    if (!current || typeof current !== 'object') continue;
    for (const [key, value] of Object.entries(current)) {
      const keyName = String(key).toLowerCase();
      if (normalizedAliases.some(alias => keyName === alias || keyName.includes(alias))) {
        return value;
      }
      if (value && typeof value === 'object') queue.push(value);
    }
  }
  return undefined;
}

function extractResponseItems(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const candidates = [value.Content, value.Data, value.Result, value.Results, value.Items, value.Records, value.List, value.Dados, value.Cadastros, value.Faturas];
  for (const candidate of candidates) {
    const items = extractResponseItems(candidate);
    if (items.length) return items;
  }
  if (value && typeof value === 'object') {
    const direct = Object.values(value).flatMap(entry => extractResponseItems(entry));
    if (direct.length) return direct;
  }
  return [];
}

function getPreviousMonthPeriod() {
  const nowParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: 'numeric'
  }).formatToParts(new Date());
  const year = Number(nowParts.find(part => part.type === 'year')?.value);
  const month = Number(nowParts.find(part => part.type === 'month')?.value);
  const start = new Date(Date.UTC(year, month - 2, 1, 3));
  const nextMonthStart = new Date(Date.UTC(year, month - 1, 1, 3));
  const end = new Date(nextMonthStart.getTime() - 1);
  const formatDate = value => new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'America/Sao_Paulo'
  }).format(value);
  return {
    start,
    end,
    startString: formatDate(start),
    endString: formatDate(end),
    label: new Intl.DateTimeFormat('pt-BR', {
      month: 'long',
      year: 'numeric',
      timeZone: 'America/Sao_Paulo'
    }).format(start)
  };
}

function normalizeNextfitBase(base) {
  if (!base || typeof base !== 'object') return base;
  const normalized = { ...base };
  normalized.ModalidadeDescricao = pickApiValue(base,
    'ModalidadeDescricao',
    'Modalidade.Descricao',
    'Modalidade.Nome',
    'Modalidade',
    'CadastroModalidade.Descricao',
    'CadastroModalidade.Nome',
    'ModalidadeDescricao.Descricao'
  ) ?? deepFindValue(base, ['modalidade', 'modalidadedescricao']);
  normalized.ModeloOperacaoDescricao = pickApiValue(base,
    'ModeloOperacaoDescricao',
    'ModeloOperacao.Descricao',
    'ModeloOperacao.Nome',
    'ModeloOperacao',
    'CadastroModeloOperacao.Descricao',
    'CadastroModeloOperacao.Nome',
    'ModeloOperacaoDescricao.Descricao'
  ) ?? deepFindValue(base, ['modelooperacao', 'modelooperacaodescricao']);
  normalized.UtilizaMultiUnidade = pickApiValue(base,
    'UtilizaMultiUnidade',
    'Tenant.UtilizaMultiUnidade',
    'Configuracao.UtilizaMultiUnidade',
    'MultiUnidade.UtilizaMultiUnidade'
  ) ?? deepFindValue(base, ['utilizamultiunidade']);
  normalized.StatusAtivacao = pickApiValue(base,
    'StatusAtivacao',
    'StatusAtivacao.Descricao',
    'StatusAtivacao.Nome',
    'Status.Ativacao',
    'StatusAtivacaoStatus.Descricao'
  ) ?? deepFindValue(base, ['statusativacao']);
  normalized.RealizouTreinamento = pickApiValue(base,
    'RealizouTreinamento',
    'RealizouTreinamentoCliente',
    'Treinamento.RealizouTreinamento',
    'Treinamento.Realizado',
    'Cliente.RealizouTreinamento'
  ) ?? deepFindValue(base, ['realizotreinamento']);
  return normalized;
}

async function listNextfitInvoices(cadastroId) {
  const id = Number(cadastroId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Selecione um cadastro válido antes de consultar as faturas.');
  }
  const supportState = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  if (Number(supportState[NEXTFIT_SUPPORT_KEY]?.cadastroId) !== id) {
    throw new Error('Selecione novamente o cadastro antes de consultar as faturas.');
  }

  const query = new URLSearchParams({
    filter: JSON.stringify([{
      property: 'CodigoCadastro',
      operator: 'equal',
      value: String(id),
      and: false
    }]),
    limit: '12',
    page: '1',
    sort: JSON.stringify([{
      property: 'MesAno',
      direction: 'desc',
      format: 'DD/MM/YYYY'
    }])
  });
  const response = await requestAgentApi(`${NEXTFIT_ADM_API}/CadastroFatura/Listar?${query}`);
  const result = await nextfitJson(response, 'Não foi possível consultar as faturas do cadastro');
  const payload = apiContent(result, 'A busca de faturas não foi concluída.');
  const invoices = extractResponseItems(payload);
  return invoices.map(item => {
    if (!item || typeof item !== 'object') return item;
    const normalized = { ...item };
    normalized.MesAno = pickApiValue(item, 'MesAno', 'DataReferencia', 'DataVencimento', 'DataEmissao');
    normalized.DataVencimento = pickApiValue(item,
      'DataVencimento',
      'DataProximaFatura',
      'DataProximoFaturamento'
    ) ?? deepFindValue(item, ['datavencimento', 'dataproximafatura', 'dataproximofaturamento']);
    normalized.MediaClientes = pickApiValue(item,
      'MediaClientes',
      'MediaAlunosAtivos',
      'MediaAlunos',
      'MediaClientesAtivos',
      'MediaClientesAtivosAtual',
      'MediaAtivos',
      'QuantidadeMediaClientesAtivos',
      'AtivosMedia',
      'QuantidadeAtivos',
      'QtdClientesAtivos',
      'QuantidadeClientesAtivos'
    ) ?? deepFindValue(item, ['mediaclientes', 'mediaalunos', 'mediaativos', 'ativos']);
    normalized.ValorTotal = pickApiValue(item,
      'ValorTotal',
      'Valor',
      'ValorTotalFatura',
      'ValorFatura',
      'ValorMensalidade'
    ) ?? deepFindValue(item, ['valortotal', 'valor']);
    normalized.ValorProdutosAdicionais = pickApiValue(item,
      'ValorProdutosAdicionais',
      'ProdutosAdicionais',
      'ValorAdicional',
      'ValorProdutosAdicionaisFatura',
      'ValorAdicionais'
    ) ?? deepFindValue(item, ['valorprodutosadicionais', 'produtosadicionais']);
    return normalized;
  });
}

function formatNextfitDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).formatToParts(date);
  const part = type => parts.find(item => item.type === type)?.value;
  return `${part('day')}/${part('month')}/${part('year')}`;
}

async function getNextfitSdrData(cadastroId) {
  const id = Number(cadastroId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Selecione um cadastro válido antes de consultar os dados SDR.');
  }
  const supportState = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  if (Number(supportState[NEXTFIT_SUPPORT_KEY]?.cadastroId) !== id) {
    throw new Error('Selecione novamente o cadastro antes de consultar os dados SDR.');
  }

  const fieldsContracts = [
    'Id', 'CodigoPreCadastro', 'DataCriacao', 'Tipo', 'MesesExtensao', 'Status',
    'DataLimiteAssinatura', 'DataAssinatura', 'UrlDocAssinadoAutentique',
    'UrlDocOriginalAutentique', 'UuidAutentique', 'PreCadastro.TipoContrato',
    'MotivoCancelamento', 'Signatarios.Nome', 'Signatarios.Email',
    'Signatarios.UrlAssinatura', 'Signatarios.Status', 'Signatarios.Tipo',
    'PreCadastro.Guid', 'PreCadastro.Id', 'PreCadastro.Valido', 'PreCadastro.Etapa',
    'PreCadastro.FormaPagamento'
  ];
  const fieldsObservations = [
    'Observacao', 'UsuarioCriacao.Nome', 'DataCriacao'
  ];
  const load = async (label, request) => {
    try {
      return { data: await request() };
    } catch (error) {
      return { error: error.message || `Não foi possível consultar ${label}.` };
    }
  };
  const [loyalty, invoices, owners, contracts, observations] = await Promise.all([
    load('a fidelidade', async () => {
      const query = new URLSearchParams({
        Codigo: String(id),
        MesAno: formatNextfitDate()
      });
      const response = await requestAgentApi(`${NEXTFIT_ADM_API}/Cadastro/RecuperarResumo?${query}`);
      const result = await nextfitJson(response, 'Não foi possível consultar a fidelidade do cadastro');
      return apiContent(result, 'A consulta de fidelidade não foi concluída.');
    }),
    load('as faturas', () => listNextfitInvoices(id)),
    load('o proprietário', async () => {
      const query = new URLSearchParams({
        filter: JSON.stringify([{
          property: 'CodigoCadastro',
          operator: 'equal',
          value: String(id),
          and: false
        }]),
        includes: JSON.stringify([])
      });
      const response = await requestAgentApi(`${NEXTFIT_ADM_API}/CadastroDono/Listar?${query}`);
      const result = await nextfitJson(response, 'Não foi possível consultar o proprietário do cadastro');
      const payload = apiContent(result, 'A consulta do proprietário não foi concluída.');
      const items = extractResponseItems(payload);
      return items.length ? items : payload && typeof payload === 'object' ? [payload] : [];
    }),
    load('os contratos', async () => {
      const query = new URLSearchParams({
        fields: JSON.stringify(fieldsContracts),
        filter: JSON.stringify([{
          property: 'CodigoCadastro',
          operator: 'equal',
          value: id,
          and: true
        }]),
        includes: JSON.stringify(['PreCadastro', 'Signatarios']),
        limit: '100',
        page: '1',
        sort: JSON.stringify([{ property: 'Id', direction: 'desc' }])
      });
      const response = await requestAgentApi(`${NEXTFIT_ADM_API}/CadastroContrato/Listar?${query}`);
      const result = await nextfitJson(response, 'Não foi possível consultar os contratos do cadastro');
      const payload = apiContent(result, 'A consulta dos contratos não foi concluída.');
      return extractResponseItems(payload);
    }),
    load('as observações', async () => {
      const query = new URLSearchParams({
        fields: JSON.stringify(fieldsObservations),
        filter: JSON.stringify([
          {
            property: 'CodigoCadastro',
            operator: 'equal',
            value: String(id),
            and: true
          },
          {
            property: 'TiposStr',
            operator: 'equal',
            value: Array.from({ length: 20 }, (_, index) => index + 1),
            and: true
          },
          { property: 'Inativo', operator: 'equal', value: false, and: true }
        ]),
        includes: JSON.stringify(['UsuarioCriacao']),
        limit: '15',
        page: '1',
        sort: JSON.stringify([{ property: 'DataCriacao', direction: 'desc' }])
      });
      const response = await requestAgentApi(`${NEXTFIT_ADM_API}/CadastroObservacao/Listar?${query}`);
      const result = await nextfitJson(response, 'Não foi possível consultar as observações do cadastro');
      const payload = apiContent(result, 'A consulta das observações não foi concluída.');
      return extractResponseItems(payload);
    })
  ]);
  return { loyalty, invoices, owners, contracts, observations };
}

async function getNextfitPriceTableName(cadastroId) {
  const path = 'CadastroFaturamento.TabelaPrecoProximo.TabelaPrecoPlano.TabelaPreco.Descricao';
  const query = new URLSearchParams({
    fields: JSON.stringify([path]),
    filter: JSON.stringify([{
      property: 'Id',
      operator: 'equal',
      value: String(cadastroId),
      and: false
    }]),
    includes: JSON.stringify([
      'CadastroFaturamento',
      'CadastroFaturamento.TabelaPrecoProximo',
      'CadastroFaturamento.TabelaPrecoProximo.TabelaPrecoPlano',
      'CadastroFaturamento.TabelaPrecoProximo.TabelaPrecoPlano.TabelaPreco'
    ])
  });
  const response = await requestAgentApi(`${NEXTFIT_ADM_API}/Cadastro/Listar?${query}`);
  const result = await nextfitJson(response, 'Não foi possível consultar o nome da tabela de preço');
  const payload = apiContent(result, 'A consulta do nome da tabela de preço não foi concluída.');
  const records = extractResponseItems(payload);
  const record = records.find(item => Number(item?.Id) === Number(cadastroId)) ||
    records[0] ||
    payload;
  const name = pickApiValue(record, path) ?? record?.[path];
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('A Next Fit não retornou o nome da tabela de preço do cadastro.');
  }
  return name.trim();
}

async function saveNextfitPriceTableName(cadastroId, name, error = '') {
  const stored = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  const support = stored[NEXTFIT_SUPPORT_KEY];
  if (Number(support?.cadastroId) !== Number(cadastroId)) return;
  await chrome.storage.session.set({
    [NEXTFIT_SUPPORT_KEY]: {
      ...support,
      priceTableName: name,
      priceTableNameError: error
    }
  });
}

async function getNextfitBusinessIndicators(cadastroId) {
  const id = Number(cadastroId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Selecione um cadastro válido antes de consultar os indicadores.');
  }
  const supportState = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  if (Number(supportState[NEXTFIT_SUPPORT_KEY]?.cadastroId) !== id) {
    throw new Error('Selecione novamente o cadastro antes de consultar os indicadores.');
  }

  const period = getPreviousMonthPeriod();
  const endpoints = [
    ['ticket', 'RecuperarIndicadorDadosTicketMedio', 'o ticket médio'],
    ['atRisk', 'RecuperarIndicadorTotalizadorClientesEmRisco', 'os clientes em risco'],
    ['churn', 'RecuperarIndicadorTotalizadorEvasao', 'o churn'],
    ['lifetime', 'RecuperarIndicadorTotalizadorTempoMedioVidaEmMeses', 'o lifetime']
  ];
  const results = await Promise.all(endpoints.map(async ([key, endpoint, label]) => {
    const query = new URLSearchParams({
      CompetenciaStr: period.endString,
      DataInicialStr: period.startString,
      DataFinalStr: period.endString,
      Comparar: 'false',
      OrigemIndicador: '1',
      IncluirAgregadores: 'false'
    });
    try {
      const response = await requestSupportApi(
        `${NEXTFIT_API}/IndicadorPessoa/${endpoint}?${query}`
      );
      const result = await nextfitJson(response, `Não foi possível consultar ${label}`);
      return [key, { data: apiContent(result, `A consulta de ${label} não foi concluída.`) }];
    } catch (error) {
      return [key, { error: error.message || `Não foi possível consultar ${label}.` }];
    }
  }));
  return {
    period: period.label,
    periodStart: period.start.toISOString(),
    indicators: Object.fromEntries(results)
  };
}

function parseNextfitPayAmount(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  let normalized = value.trim().replace(/[^\d,.-]/g, '');
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized = normalized.lastIndexOf(',') > normalized.lastIndexOf('.')
      ? normalized.replace(/\./g, '').replace(',', '.')
      : normalized.replace(/,/g, '');
  } else {
    normalized = normalized.replace(',', '.');
  }
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

function nextfitPayAmount(value, aliases) {
  const direct = parseNextfitPayAmount(value);
  if (direct !== null) return direct;
  const nested = pickApiValue(value, ...aliases) ?? deepFindValue(value, aliases);
  return parseNextfitPayAmount(nested);
}

function nextfitPayMonthKey(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  const isoMonth = text.match(/^(\d{4})-(\d{2})/);
  if (isoMonth) return `${isoMonth[1]}-${isoMonth[2]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(date);
  const year = parts.find(part => part.type === 'year')?.value;
  const month = parts.find(part => part.type === 'month')?.value;
  return year && month ? `${year}-${month}` : null;
}

function nextfitPayItemsForPeriod(content, periodStart) {
  let items = extractResponseItems(content);
  if (!items.length && content && typeof content === 'object' && !Array.isArray(content)) {
    items = [content];
  }
  const targetMonth = `${periodStart.getUTCFullYear()}-${String(periodStart.getUTCMonth() + 1).padStart(2, '0')}`;
  let hasCompetence = false;
  const matchingItems = [];
  for (const item of items) {
    const competence = pickApiValue(
      item,
      'Competencia',
      'DataCompetencia',
      'DataTransacao',
      'DataReferencia',
      'MesAno'
    ) ?? deepFindValue(item, ['competencia', 'datatransacao', 'datareferencia']);
    if (competence === undefined) continue;
    hasCompetence = true;
    if (nextfitPayMonthKey(competence) === targetMonth) matchingItems.push(item);
  }
  return hasCompetence ? matchingItems : items;
}

function nextfitPayMonthlyAmount(content, periodStart) {
  const items = nextfitPayItemsForPeriod(content, periodStart);
  const amounts = items
    .map(item => nextfitPayAmount(item, ['ValorTotal', 'ValorRecuperado', 'Valor', 'Total']))
    .filter(amount => amount !== null);
  if (amounts.length) return amounts.reduce((total, amount) => total + amount, 0);
  return nextfitPayAmount(content, ['ValorTotal', 'ValorRecuperado', 'Valor', 'Total']);
}

function nextfitPayReceiptMethods(content, periodStart) {
  const items = nextfitPayItemsForPeriod(content, periodStart);
  const amountAliases = [
    'ValorTotal',
    'ValorTransacionado',
    'ValorRecebido',
    'TotalRecebido',
    'Valor'
  ];
  const countAliases = [
    'QuantidadeTransacoes',
    'TotalTransacoes',
    'QuantidadeRecebimentos',
    'Quantidade',
    'Qtd'
  ];
  const methodAliases = [
    'MetodoPagamento.Descricao',
    'FormaPagamento.Descricao',
    'MeioPagamento.Descricao',
    'NomeMetodoPagamento',
    'DescricaoMetodoPagamento',
    'MetodoPagamento',
    'FormaPagamento',
    'MeioPagamento',
    'TipoPagamento',
    'Descricao',
    'Nome',
    'Metodo'
  ];
  const rows = items.map(item => {
    let method = pickApiValue(item, ...methodAliases) ??
      deepFindValue(item, ['metodopagamento', 'formapagamento', 'meiopagamento', 'metodo']);
    if (method && typeof method === 'object') {
      method = pickApiValue(method, 'Descricao', 'Nome', 'Sigla');
    }
    return {
      method: typeof method === 'string' && method.trim() ? method.trim() : '',
      amount: nextfitPayAmount(item, amountAliases),
      count: nextfitPayAmount(item, countAliases)
    };
  });
  if (!rows.length) {
    const amount = nextfitPayAmount(content, amountAliases);
    return amount === null ? [] : [{ method: 'Volume transacionado', amount, count: null }];
  }

  const namedRows = rows.filter(row => row.method);
  if (!namedRows.length) {
    const amounts = rows.map(row => row.amount).filter(amount => amount !== null);
    const counts = rows.map(row => row.count).filter(count => count !== null);
    return [{
      method: 'Volume transacionado',
      amount: amounts.length ? amounts.reduce((total, amount) => total + amount, 0) : null,
      count: counts.length ? counts.reduce((total, count) => total + count, 0) : null
    }];
  }

  const totalsByMethod = new Map();
  for (const row of namedRows) {
    const key = row.method.toLocaleLowerCase('pt-BR');
    const total = totalsByMethod.get(key);
    if (!total) {
      totalsByMethod.set(key, { ...row });
      continue;
    }
    if (row.amount !== null) total.amount = (total.amount || 0) + row.amount;
    if (row.count !== null) total.count = (total.count || 0) + row.count;
  }
  return [...totalsByMethod.values()];
}

async function getNextfitPaySummary(cadastroId) {
  const id = Number(cadastroId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Selecione um cadastro válido antes de consultar o Next Fit Pay.');
  }
  const supportState = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  if (Number(supportState[NEXTFIT_SUPPORT_KEY]?.cadastroId) !== id) {
    throw new Error('Selecione novamente o cadastro antes de consultar o Next Fit Pay.');
  }

  const period = getPreviousMonthPeriod();
  let noNfpMarkerError = '';
  try {
    // This endpoint is present only for bases without Next Fit Pay.
    const response = await requestSupportApi(
      `${NEXTFIT_API}/ConfigPagtoOnline/RecuperarTabelaPrecoPayDisponivel`
    );
    await nextfitJson(response, 'Não foi possível verificar a configuração do Next Fit Pay');
    return { usesNfp: false, period: period.label };
  } catch (error) {
    noNfpMarkerError = error.message || 'Não foi possível consultar a configuração do Next Fit Pay.';
  }

  const load = async (label, url) => {
    try {
      const response = await requestSupportApi(url);
      const result = await nextfitJson(response, `Não foi possível consultar ${label}`);
      return { data: apiContent(result, `A consulta de ${label} não foi concluída.`) };
    } catch (error) {
      return { error: error.message || `Não foi possível consultar ${label}.` };
    }
  };
  const recoveryQuery = new URLSearchParams({
    DataInicialStr: period.startString,
    DataFinalStr: period.endString
  });
  const receiptsFilter = JSON.stringify([
    {
      property: 'DataTransacao',
      operator: 'greaterOrEqual',
      value: period.start.toISOString()
    },
    {
      property: 'DataTransacao',
      operator: 'lessOrEqual',
      value: period.end.toISOString()
    }
  ]);
  const receiptsQuery = new URLSearchParams({
    page: '1',
    limit: '30',
    filter: receiptsFilter
  });
  const [availableBalance, collectionRecovery, futureBalance, receipts] = await Promise.all([
    load('o saldo disponível', `${NEXTFIT_API}/ConfigPagtoOnline/RecuperarSaldoDisponivel`),
    load(
      'o valor recuperado pela inteligência de cobrança',
      `${NEXTFIT_API}/IndicadorReceita/RecuperarIndicadorDadosReceitasRecuperadasComMotorCobranca?${recoveryQuery}`
    ),
    load('o saldo futuro', `${NEXTFIT_API}/ConfigPagtoOnline/RecuperarSaldoFuturoTotal`),
    load(
      'os recebimentos por método de pagamento',
      `${NEXTFIT_API}/ReceberTransacao/RecuperarRecebimentosPorMetodoPagamento?${receiptsQuery}`
    )
  ]);
  const metrics = {
    availableBalance: availableBalance.error
      ? availableBalance
      : { data: nextfitPayAmount(availableBalance.data, ['SaldoDisponivel', 'Saldo', 'Valor']) },
    collectionRecovery: collectionRecovery.error
      ? collectionRecovery
      : { data: nextfitPayMonthlyAmount(collectionRecovery.data, period.start) },
    futureBalance: futureBalance.error
      ? futureBalance
      : { data: nextfitPayAmount(futureBalance.data, [
        'SaldoFuturoTotal',
        'SaldoFuturo',
        'ValorTotal',
        'Valor',
        'Saldo'
      ]) },
    receiptsByMethod: receipts.error
      ? receipts
      : { data: nextfitPayReceiptMethods(receipts.data, period.start) }
  };
  const usesNfp = Object.values(metrics).some(metric => !metric.error) ? true : null;
  return {
    usesNfp,
    period: period.label,
    markerError: usesNfp === null ? noNfpMarkerError : '',
    metrics
  };
}

function findObservationModel(value, depth = 0) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 8) return null;
  if (
    Object.prototype.hasOwnProperty.call(value, 'Observacao') &&
    Object.prototype.hasOwnProperty.call(value, 'CodigoCadastro') &&
    Object.prototype.hasOwnProperty.call(value, 'Tipo')
  ) {
    return value;
  }
  for (const [key, nested] of Object.entries(value)) {
    if (/cadastroobservacao/i.test(key) && nested && typeof nested === 'object' && !Array.isArray(nested)) {
      return nested;
    }
    const match = findObservationModel(nested, depth + 1);
    if (match) return match;
  }
  return null;
}

function buildNextfitObservationPayload(model, cadastroId, observation, type) {
  if (!Object.prototype.hasOwnProperty.call(NEXTFIT_OBSERVATION_TYPES, type)) {
    throw new Error('Selecione um tipo de observação válido.');
  }
  return {
    ...model,
    Observacao: observation,
    CodigoCadastro: cadastroId,
    Tipo: NEXTFIT_OBSERVATION_TYPES[type]
  };
}

async function getNextfitNewObservationData(cadastroId) {
  const id = Number(cadastroId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Selecione um cadastro válido antes de criar uma observação.');
  }
  const state = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  const support = state[NEXTFIT_SUPPORT_KEY];
  if (Number(support?.cadastroId) !== id) {
    throw new Error('Selecione novamente o cadastro antes de criar uma observação.');
  }
  const response = await requestAgentApi(
    `${NEXTFIT_ADM_API}/CadastroObservacao/RecuperarDadosNovoCadastroObservacao`
  );
  const result = await nextfitJson(response, 'Não foi possível carregar os dados para uma nova observação');
  const data = apiContent(result, 'A busca dos dados para nova observação não foi concluída.');
  const model = findObservationModel(data) || {
    Observacao: '',
    CodigoCadastro: id,
    Tipo: NEXTFIT_OBSERVATION_TYPES.Perda
  };
  await chrome.storage.session.set({
    [NEXTFIT_OBSERVATION_FORM_KEY]: {
      cadastroId: id,
      model
    }
  });
  return { types: Object.keys(NEXTFIT_OBSERVATION_TYPES) };
}

async function createNextfitObservation(cadastroId, observation, type) {
  const id = Number(cadastroId);
  const text = typeof observation === 'string' ? observation.trim() : '';
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Selecione um cadastro válido antes de criar uma observação.');
  }
  if (!text || text.length > 3000) {
    throw new Error('A observação deve ter entre 1 e 3000 caracteres.');
  }
  const [supportState, formState] = await Promise.all([
    chrome.storage.session.get(NEXTFIT_SUPPORT_KEY),
    chrome.storage.session.get(NEXTFIT_OBSERVATION_FORM_KEY)
  ]);
  const support = supportState[NEXTFIT_SUPPORT_KEY];
  const form = formState[NEXTFIT_OBSERVATION_FORM_KEY];
  if (Number(support?.cadastroId) !== id || Number(form?.cadastroId) !== id) {
    throw new Error('Carregue novamente o tipo da observação para o cadastro selecionado.');
  }

  const body = buildNextfitObservationPayload(form.model, id, text, type);
  const response = await requestAgentApi(`${NEXTFIT_ADM_API}/CadastroObservacao`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const result = await nextfitJson(response, 'Não foi possível registrar a observação');
  apiContent(result, 'A Next Fit não confirmou o registro da observação.');
  return { created: true };
}

async function listNextfitPriceTable(cadastroId) {
  const id = Number(cadastroId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Selecione um cadastro válido antes de consultar a tabela de preços.');
  }
  const supportState = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  if (Number(supportState[NEXTFIT_SUPPORT_KEY]?.cadastroId) !== id) {
    throw new Error('Selecione novamente o cadastro antes de consultar a tabela de preços.');
  }

  const query = new URLSearchParams({
    filter: JSON.stringify([
      { property: 'CodigoCadastro', operator: 'equal', value: String(id), and: false },
      { property: 'Inativo', operator: 'equal', value: false, and: true }
    ]),
    includes: JSON.stringify(['TabelaPrecoPlano', 'TabelaPrecoPlano.Plano']),
    page: '1'
  });
  const response = await requestAgentApi(`${NEXTFIT_ADM_API}/CadastroTabelaPreco?${query}`);
  const result = await nextfitJson(response, 'Não foi possível consultar a tabela de preços do cadastro');
  const payload = apiContent(result, 'A busca da tabela de preços não foi concluída.');
  const numericValue = value =>
    typeof value === 'number' || (typeof value === 'string' && value.trim())
      ? Number(value)
      : Number.NaN;
  const rows = extractResponseItems(payload)
    .filter(item => item && typeof item === 'object' && !Array.isArray(item))
    .map(item => {
      const originalValue = numericValue(pickApiValue(item, 'TabelaPrecoPlano.Valor', 'Valor'));
      const discountPercent = numericValue(pickApiValue(
        item,
        'TabelaPrecoPlano.PercDesconto',
        'PercDesconto'
      ));
      return {
        Inicio: numericValue(item.Inicio),
        Fim: numericValue(item.Fim),
        Valor: originalValue * (1 - discountPercent / 100),
        PercDesconto: discountPercent
      };
    })
    .filter(item =>
      Number.isFinite(item.Inicio) &&
      Number.isFinite(item.Fim) &&
      item.Inicio <= item.Fim &&
      Number.isFinite(item.Valor) &&
      item.Valor >= 0 &&
      Number.isFinite(item.PercDesconto) &&
      item.PercDesconto >= 0 &&
      item.PercDesconto <= 100
    );
  if (!rows.length) {
    throw new Error('A tabela de preços não retornou faixas, valores e descontos válidos.');
  }
  return rows;
}

async function searchNextfitBases(value) {
  const input = typeof value === 'string' ? value.trim() : '';
  const phone = input.replace(/\D/g, '');
  const normalized = phone.length >= 10 && phone.length <= 13 ? phone : input;
  const isPhone = /^\d{10,13}$/.test(phone);
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input);
  if (!isPhone && !isEmail) {
    throw new Error(isPhone === false && isEmail === false
      ? 'Informe um telefone com DDD ou um e-mail de cliente válido.'
      : 'Informe um telefone com DDD ou um e-mail de cliente válido.');
  }
  const searchTerms = isPhone ? getNextfitPhoneSearchTerms(phone) : [normalized];
  const results = await Promise.all(searchTerms.map(async searchTerm => {
    const query = new URLSearchParams({
      Ativacao: 'null',
      DataCancelamentoFinal: 'null',
      DataCancelamentoInicial: 'null',
      DataInicioFinal: 'null',
      DataInicioInicial: 'null',
      DataUltimoAcessoFinal: 'null',
      DataUltimoAcessoInicial: 'null',
      EmAtencao: 'null',
      PesquisaGeral: searchTerm,
      RealizouTreinamento: 'null',
      Status: '[1,3,2,5,6]',
      Trial: 'null',
      Vip: 'null',
      page: '1',
      sort: JSON.stringify([
        { property: 'DataCriacao', direction: 'desc' },
        { property: 'Id', direction: 'desc' }
      ])
    });
    const response = await requestAgentApi(`${NEXTFIT_ADM_API}/Cadastro/ListarView?${query}`);
    const result = await nextfitJson(response, 'Não foi possível buscar os cadastros');
    const bases = apiContent(result, 'A busca de cadastros não foi concluída.');
    if (!Array.isArray(bases)) throw new Error('A Next Fit retornou uma lista de cadastros inválida.');
    return bases.map(normalizeNextfitBase);
  }));
  const uniqueBases = new Map();
  for (const base of results.flat()) {
    const id = base?.Id ?? base?.CodigoCadastro;
    uniqueBases.set(id == null ? JSON.stringify(base) : String(id), base);
  }
  return [...uniqueBases.values()];
}

function getNextfitPhoneSearchTerms(phone) {
  const hasCountryCode = phone.startsWith('55') && (phone.length === 12 || phone.length === 13);
  const nationalPhone = hasCountryCode ? phone.slice(2) : phone;
  let alternate;
  if (nationalPhone.length === 10) {
    alternate = `${nationalPhone.slice(0, 2)}9${nationalPhone.slice(2)}`;
  } else if (nationalPhone.length === 11 && nationalPhone[2] === '9') {
    alternate = `${nationalPhone.slice(0, 2)}${nationalPhone.slice(3)}`;
  }
  if (!alternate) return [phone];
  return hasCountryCode ? [phone, `55${alternate}`] : [phone, alternate];
}

async function getNextfitUsers(cadastroId) {
  const query = new URLSearchParams({
    AcessoBloqueado: 'false',
    CodigoCadastro: String(cadastroId),
    Inativo: 'false',
    limit: '20',
    page: '1',
    sort: JSON.stringify([
      { property: 'Inativo', direction: 'asc' },
      { property: 'TipoPerfil', direction: 'asc' },
      { property: 'Nome', direction: 'asc' }
    ])
  });
  const response = await requestAgentApi(`${NEXTFIT_ADM_API}/Usuario/RecuperarUsuariosCadastro?${query}`);
  const result = await nextfitJson(response, 'Não foi possível consultar os usuários da base');
  const users = apiContent(result, 'Não foi possível consultar os usuários da base.');
  if (!Array.isArray(users)) throw new Error('A Next Fit retornou uma lista de usuários inválida.');
  return users;
}

function selectSupportMaster(users) {
  return users.find(user => user.TipoPerfil === 4) ||
    users.find(user => user.TipoPerfil === 1) ||
    users.find(user => user.TipoPerfil === 5) ||
    users[0] ||
    null;
}

async function createNextfitSupportSession(cadastro, conversationId) {
  const cadastroId = Number(cadastro?.Id);
  const unitCode = Number(cadastro?.CodigoUnidade);
  if (!Number.isSafeInteger(cadastroId) || cadastroId <= 0 ||
      !Number.isSafeInteger(unitCode) || unitCode <= 0) {
    throw new Error('O cadastro retornou um código inválido.');
  }

  await chrome.storage.session.remove([NEXTFIT_SUPPORT_KEY, NEXTFIT_OBSERVATION_FORM_KEY]);
  const users = await getNextfitUsers(cadastroId);
  const master = selectSupportMaster(users);
  if (!master?.Id) throw new Error('Não há usuário ativo na base para registrar o acesso de suporte.');
  const support = {
    cadastroId,
    unitCode,
    masterUserId: master.Id,
    baseName: cadastro.Nome || cadastro.RazaoSocial || cadastro.NomeFantasia || `Cadastro ${cadastroId}`,
    conversationId: typeof conversationId === 'string' ? conversationId.slice(0, 120) : ''
  };
  await renewSupportAccess(support);
  return {
    support,
    base: {
      Id: cadastroId,
      CodigoUnidade: unitCode,
      Nome: support.baseName
    }
  };
}

async function selectNextfitDashboardBase(cadastro, conversationId) {
  const cadastroId = Number(cadastro?.Id);
  if (!Number.isSafeInteger(cadastroId) || cadastroId <= 0) {
    throw new Error('O cadastro selecionado não tem um código válido.');
  }
  const session = await createNextfitSupportSession(cadastro, conversationId);
  const userId = Number(session.support.masterUserId);
  const environmentQuery = new URLSearchParams({ CodigoUsuario: String(userId) });
  const environmentResponse = await requestSupportApi(
    `${NEXTFIT_API}/Usuario/RecuperarAmbienteUsuario?${environmentQuery}`
  );
  const environmentResult = await nextfitJson(
    environmentResponse,
    'Não foi possível carregar os dados do cadastro'
  );
  const environment = apiContent(
    environmentResult,
    'A Next Fit não retornou os dados do cadastro.'
  );
  if (!environment || typeof environment !== 'object' || Array.isArray(environment)) {
    throw new Error('A Next Fit retornou os dados do cadastro em um formato inválido.');
  }
  const normalizedBase = normalizeNextfitBase({
    ...cadastro,
    ...environment,
    Id: environment.CodigoCadastro ?? cadastroId,
    CodigoUnidade: environment.CodigoUnidade ?? cadastro.CodigoUnidade,
    Nome: environment.NomeFantasiaUnidade ?? cadastro.Nome ?? cadastro.RazaoSocial,
    DataCriacao: environment.DataProvisionamento ?? cadastro.DataCriacao,
    StatusAtivacao: environment.Ativacao ?? environment.StatusAtivacao,
    EmAtencao: environment.Atencao ?? environment.EmAtencao
  });
  const priceTableNamePath =
    'CadastroFaturamento.TabelaPrecoProximo.TabelaPrecoPlano.TabelaPreco.Descricao';
  normalizedBase.TabelaPrecoNome =
    pickApiValue(cadastro, priceTableNamePath) ??
    pickApiValue(environment, priceTableNamePath) ??
    '';
  try {
    normalizedBase.FaturasRecentes = await listNextfitInvoices(cadastroId);
    normalizedBase.FaturasErro = '';
  } catch (error) {
    normalizedBase.FaturasRecentes = [];
    normalizedBase.FaturasErro = error.message || 'Não foi possível carregar as faturas do cadastro.';
  }
  try {
    normalizedBase.TabelaPrecoFit = await listNextfitPriceTable(cadastroId);
    normalizedBase.TabelaPrecoErro = '';
  } catch (error) {
    normalizedBase.TabelaPrecoFit = [];
    normalizedBase.TabelaPrecoErro = error.message || 'Não foi possível carregar a tabela de preços.';
  }
  if (!normalizedBase.TabelaPrecoNome) {
    try {
      normalizedBase.TabelaPrecoNome = await getNextfitPriceTableName(cadastroId);
      normalizedBase.TabelaPrecoNomeErro = '';
    } catch (error) {
      normalizedBase.TabelaPrecoNomeErro =
        error.message || 'Não foi possível carregar o nome da tabela de preço.';
    }
  }
  try {
    await saveNextfitPriceTableName(
      cadastroId,
      normalizedBase.TabelaPrecoNome,
      normalizedBase.TabelaPrecoNomeErro || ''
    );
  } catch (error) {
    normalizedBase.TabelaPrecoNomeErro = normalizedBase.TabelaPrecoNomeErro
      ? `${normalizedBase.TabelaPrecoNomeErro} Não foi possível salvar essa informação na sessão: ${error.message}`
      : `Não foi possível salvar o nome da tabela de preço na sessão: ${error.message}`;
  }
  return { base: normalizedBase };
}

async function getNextfitSupportUrl() {
  const stored = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
  const support = stored[NEXTFIT_SUPPORT_KEY];
  if (!support?.unitCode || !support?.cadastroId || !support?.masterUserId) {
    throw new Error('Selecione uma base antes de acessar o sistema.');
  }
  const access = await createNextfitSupportAccess(support);
  const url = new URL('https://app.nextfit.com.br/acesso-suporte');
  url.searchParams.set('codigo', access.CodigoCurto);
  url.searchParams.set('codigoUnidade', String(support.unitCode));
  return url.toString();
}

async function openNextfitSupportSystem() {
  const url = await getNextfitSupportUrl();
  try {
    await chrome.windows.create({ url, incognito: true });
  } catch {
    throw new Error('Não foi possível abrir a janela anônima. Ative “Permitir no modo anônimo” nas configurações da extensão e tente novamente.');
  }
  return { opened: true };
}

async function handleNextfitMessage(message, sender) {
  assertNextfitMessage(message, sender);
  if (![
    'help-curupaco:nextfit:status',
    'help-curupaco:nextfit:login',
    'help-curupaco:nextfit:logout'
  ].includes(message.type)) {
    const session = await getNextfitSession();
    if (!session?.accessToken) {
      throw new Error('Conecte-se à sua conta Next Fit primeiro.');
    }
  }
  switch (message.type) {
    case 'help-curupaco:nextfit:status': {
      const session = await getNextfitSession();
      const savedEmail = await chrome.storage.local.get(NEXTFIT_EMAIL_KEY);
      const supportState = await chrome.storage.session.get(NEXTFIT_SUPPORT_KEY);
      const support = supportState[NEXTFIT_SUPPORT_KEY];
      return {
        authenticated: Boolean(session?.accessToken),
        email: savedEmail[NEXTFIT_EMAIL_KEY] || '',
        base: support?.cadastroId && support?.unitCode &&
          typeof message.conversationId === 'string' &&
          message.conversationId === support.conversationId
          ? {
            Id: support.cadastroId,
            CodigoUnidade: support.unitCode,
            Nome: support.baseName || `Cadastro ${support.cadastroId}`,
            TabelaPrecoNome: support.priceTableName || '',
            TabelaPrecoNomeErro: support.priceTableNameError || ''
          }
          : null
      };
    }
    case 'help-curupaco:nextfit:login': {
      const email = typeof message.email === 'string' ? message.email.trim() : '';
      const password = typeof message.password === 'string' ? message.password : '';
      const code = typeof message.code === 'string' ? message.code.trim() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || !code) {
        throw new Error('Preencha e-mail, senha e código de acesso.');
      }
      const response = await fetch(`${NEXTFIT_ADM_API}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          username: email,
          password,
          grant_type: 'password',
          code
        })
      });
      if (!response.ok) throw new Error('Não foi possível entrar. Confira e-mail, senha e código de acesso.');
      const tokens = await nextfitJson(response, 'Não foi possível concluir o login');
      if (!tokens?.access_token || !tokens?.refresh_token) {
        throw new Error('A Next Fit não retornou os dados necessários para a sessão.');
      }
      await saveNextfitSession({
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        expiresAt: Date.now() + Number(tokens.expires_in || 0) * 1000,
        authenticatedOn: getLocalDateKey(),
        email
      });
      return { authenticated: true };
    }
    case 'help-curupaco:nextfit:logout':
      await chrome.storage.session.remove([
        NEXTFIT_SESSION_KEY,
        NEXTFIT_SUPPORT_KEY,
        NEXTFIT_OBSERVATION_FORM_KEY
      ]);
      return { loggedOut: true };
    case 'help-curupaco:nextfit:base:search':
      return searchNextfitBases(message.query || message.phone || message.email);
    case 'help-curupaco:nextfit:dashboard:base:select':
      return selectNextfitDashboardBase(message.cadastro, message.conversationId);
    case 'help-curupaco:nextfit:invoice:list':
      return listNextfitInvoices(message.cadastroId);
    case 'help-curupaco:nextfit:sdr:list':
      return getNextfitSdrData(message.cadastroId);
    case 'help-curupaco:nextfit:business-indicators:list':
      return getNextfitBusinessIndicators(message.cadastroId);
    case 'help-curupaco:nextfit:pay:summary':
      return getNextfitPaySummary(message.cadastroId);
    case 'help-curupaco:nextfit:observation:form':
      return getNextfitNewObservationData(message.cadastroId);
    case 'help-curupaco:nextfit:observation:create':
      return createNextfitObservation(message.cadastroId, message.observation, message.observationType);
    case 'help-curupaco:nextfit:access:open':
      return openNextfitSupportSystem();
    case 'help-curupaco:nextfit:access:link':
      return { url: await getNextfitSupportUrl() };
    default:
      throw new Error('Operação Next Fit não reconhecida.');
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (typeof message?.type !== 'string' || !message.type.startsWith('help-curupaco:nextfit:')) {
    return false;
  }
  handleNextfitMessage(message, sender).then(
    data => sendResponse({ ok: true, data }),
    error => sendResponse({ ok: false, error: error.message || 'Falha ao acessar a Next Fit.' })
  );
  return true;
});
