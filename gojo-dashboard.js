const MESSAGE_PREFIX = 'help-curupaco:nextfit:';
const AGENT_EMAIL_KEY = 'helpCurupacoNextfitAgentEmail';
const LOGIN_CREDENTIALS_KEY = 'helpCurupacoNextfitLoginCredentials';
const NEXTFIT_SESSION_KEY = 'helpCurupacoNextfitSession';
const WHATSAPP_ORIGIN = 'https://web.whatsapp.com';
const GOOGLE_CALENDAR_CONNECTED_KEY = 'helpGojoGoogleCalendarConnected';
const GOOGLE_CALENDAR_ID_KEY = 'helpGojoGoogleCalendarId';
const LAST_PANEL_TAB_KEY = 'helpGojoLastPanelTab';
const THEME_KEY = 'helpGojoTheme';
const OBSERVATION_PRESETS = {
  'Contato inicial': '📈EXPANSÃO CS - @contatoiniciado',
  'Sem sucesso': '📈EXPANSÃO CS - @expansaosemsucesso'
};

if (window.parent !== window) document.body.classList.add('embedded');

const appHeader = document.querySelector('.app-header');
if (window.parent !== window) {
  let headerDrag = null;
  const finishHeaderDrag = event => {
    if (!headerDrag) return;
    if (headerDrag.dragging) {
      window.parent.postMessage({
        type: 'help-gojo:panel:drag',
        phase: 'end',
        screenX: event.screenX,
        screenY: event.screenY
      }, WHATSAPP_ORIGIN);
      appHeader.classList.remove('is-dragging');
    }
    headerDrag = null;
  };

  appHeader.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    headerDrag = {
      pointerId: event.pointerId,
      startX: event.screenX,
      startY: event.screenY,
      dragging: false
    };
  });
  document.addEventListener('pointermove', event => {
    if (!headerDrag || event.pointerId !== headerDrag.pointerId) return;
    if (!headerDrag.dragging) {
      if (Math.hypot(event.screenX - headerDrag.startX, event.screenY - headerDrag.startY) < 4) return;
      headerDrag.dragging = true;
      appHeader.setPointerCapture(event.pointerId);
      appHeader.classList.add('is-dragging');
      window.parent.postMessage({
        type: 'help-gojo:panel:drag',
        phase: 'start',
        startScreenX: headerDrag.startX,
        startScreenY: headerDrag.startY,
        screenX: event.screenX,
        screenY: event.screenY
      }, WHATSAPP_ORIGIN);
    } else {
      window.parent.postMessage({
        type: 'help-gojo:panel:drag',
        phase: 'move',
        screenX: event.screenX,
        screenY: event.screenY
      }, WHATSAPP_ORIGIN);
    }
    event.preventDefault();
  });
  document.addEventListener('pointerup', finishHeaderDrag);
  document.addEventListener('pointercancel', finishHeaderDrag);
}

const statusElement = document.getElementById('status');
const loginView = document.getElementById('login-view');
const workspaceView = document.getElementById('workspace-view');
const matchesElement = document.getElementById('matches');
const searchInput = document.getElementById('client-phone');
const sdrMatchesElement = document.getElementById('sdr-matches');
const sdrSearchInput = document.getElementById('sdr-client-phone');
let customerPhone = '';
let conversationId = '';
let selectedBase = null;
let searchSequence = 0;
let selectionSequence = 0;
let indicatorsRequestSequence = 0;
let nextfitPayRequestSequence = 0;
let observationRequestSequence = 0;
let sdrRequestSequence = 0;
let observationReadyCadastroId = null;
let googleCalendarToken = '';
let googleCalendarId = '';
let googleCalendars = [];
let googleCalendarConnected = false;

function showStatus(message, kind = '') {
  statusElement.textContent = message;
  statusElement.className = `status${kind ? ` ${kind}` : ''}`;
  statusElement.hidden = false;
}

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  const toggle = document.getElementById('theme-toggle');
  toggle.textContent = isDark ? 'Claro' : 'Escuro';
  toggle.setAttribute('aria-label', isDark ? 'Ativar tema claro' : 'Ativar tema escuro');
  toggle.setAttribute('aria-pressed', String(isDark));
}

function showSdrSearchStatus(message, kind = '') {
  const status = document.getElementById('sdr-search-status');
  status.textContent = message;
  status.className = `status${kind ? ` ${kind}` : ''}`;
  status.hidden = !message;
}

function activeSearchStatusHandler() {
  return document.getElementById('sdr-panel').hidden ? showStatus : showSdrSearchStatus;
}

function clearStatus() {
  statusElement.hidden = true;
  statusElement.textContent = '';
}

function setBusy(form, busy, busyText) {
  const button = form.querySelector('button[type="submit"]');
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.textContent = busyText;
  } else {
    button.textContent = button.dataset.originalText || button.textContent;
  }
  button.disabled = busy;
}

async function send(messageType, data = {}) {
  const response = await chrome.runtime.sendMessage({
    type: `${MESSAGE_PREFIX}${messageType}`,
    ...data
  });
  if (!response?.ok) {
    const error = response?.error || 'Não foi possível concluir a operação.';
    if (/conecte-se à sua conta next fit primeiro|a sessão da next fit expirou\. entre novamente/i.test(error)) {
      await requireAuthentication(error);
    }
    throw new Error(error);
  }
  return response.data;
}

async function requireAuthentication(message = 'Sua sessão foi desconectada. Entre novamente.') {
  const emailInput = document.querySelector('#login-form [name="email"]');
  if (emailInput && !emailInput.value) {
    const saved = await chrome.storage.local.get(AGENT_EMAIL_KEY);
    emailInput.value = saved[AGENT_EMAIL_KEY] || '';
  }
  selectedBase = null;
  selectionSequence += 1;
  searchSequence += 1;
  indicatorsRequestSequence += 1;
  nextfitPayRequestSequence += 1;
  observationRequestSequence += 1;
  resetObservationForm();
  resetBusinessIndicators('Conecte-se novamente');
  resetNextfitPaySummary('Conecte-se novamente');
  document.getElementById('selected-view').hidden = true;
  loadSdrData();
  selectPanelTab('customer-tab', false);
  workspaceView.hidden = true;
  loginView.hidden = false;
  showStatus(message, 'error');
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (
    areaName === 'session' &&
    changes[NEXTFIT_SESSION_KEY]?.oldValue &&
    !changes[NEXTFIT_SESSION_KEY]?.newValue
  ) {
    requireAuthentication().catch(error => showStatus(error.message, 'error'));
  }
});

function normalizedPhone(value) {
  let phone = String(value || '').replace(/\D/g, '');
  if (phone.startsWith('55') && (phone.length === 12 || phone.length === 13)) {
    phone = phone.slice(2);
  }
  return phone;
}

function normalizedSearchValue(value) {
  const query = String(value || '').trim();
  return /[^\d\s().+-]/.test(query) ? query : normalizedPhone(query);
}

function apiName(item) {
  return item?.Nome || item?.RazaoSocial || item?.NomeFantasia || 'Cadastro Next Fit';
}

function yesNoUnknown(value) {
  if (value === true) return 'Sim';
  if (value === false) return 'Não';
  return 'Não informado';
}

function firstDefined(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function pickNestedValue(source, ...paths) {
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

function normalizeBaseRecord(base) {
  if (!base || typeof base !== 'object') return base;
  const normalized = { ...base };
  normalized.ModalidadeDescricao = firstDefined(
    base.ModalidadeDescricao,
    pickNestedValue(base, 'Modalidade.Descricao', 'Modalidade.Nome', 'CadastroModalidade.Descricao', 'CadastroModalidade.Nome'),
    base.Modalidade,
    deepFindValue(base, ['modalidade', 'modalidadedescricao'])
  );
  normalized.ModeloOperacaoDescricao = firstDefined(
    base.ModeloOperacaoDescricao,
    pickNestedValue(base, 'ModeloOperacao.Descricao', 'ModeloOperacao.Nome', 'CadastroModeloOperacao.Descricao', 'CadastroModeloOperacao.Nome'),
    base.ModeloOperacao,
    deepFindValue(base, ['modelooperacao', 'modelooperacaodescricao'])
  );
  normalized.UtilizaMultiUnidade = firstDefined(
    base.UtilizaMultiUnidade,
    base.Tenant?.UtilizaMultiUnidade,
    base.Configuracao?.UtilizaMultiUnidade,
    pickNestedValue(base, 'Tenant.UtilizaMultiUnidade', 'Configuracao.UtilizaMultiUnidade'),
    deepFindValue(base, ['utilizamultiunidade'])
  );
  normalized.EmAtencao = firstDefined(
    base.EmAtencao,
    base.Atencao,
    deepFindValue(base, ['ematencao', 'atencao'])
  );
  normalized.StatusAtivacao = firstDefined(
    base.StatusAtivacao,
    base.Ativacao,
    base.Status?.Ativacao,
    pickNestedValue(base, 'StatusAtivacao.Descricao', 'StatusAtivacao.Nome', 'Status.Ativacao.Descricao', 'Status.Ativacao.Nome'),
    base.Status,
    deepFindValue(base, ['statusativacao'])
  );
  normalized.RealizouTreinamento = firstDefined(
    base.RealizouTreinamento,
    base.Treinamento?.RealizouTreinamento,
    base.Treinamento?.Realizado,
    pickNestedValue(base, 'Treinamento.RealizouTreinamento', 'Treinamento.Realizado'),
    deepFindValue(base, ['realizotreinamento'])
  );
  return normalized;
}

function displayApiValue(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return yesNoUnknown(value);
  if (value && typeof value === 'object') {
    const description = value.Descricao || value.Nome || value.DescricaoStatus;
    if (typeof description === 'string') return description;
    return JSON.stringify(value);
  }
  return 'Não informado';
}

function formatBaseTenure(value) {
  if (!value) return 'Não informado';
  let start;
  if (typeof value === 'string') {
    const isoDate = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const brazilianDate = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (isoDate) {
      start = new Date(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3]));
    } else if (brazilianDate) {
      start = new Date(Number(brazilianDate[3]), Number(brazilianDate[2]) - 1, Number(brazilianDate[1]));
    } else {
      start = new Date(value);
    }
  } else {
    start = new Date(value);
  }
  if (Number.isNaN(start.getTime())) return 'Não informado';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  start.setHours(0, 0, 0, 0);
  if (start > today) return 'Data futura';
  let months = (today.getFullYear() - start.getFullYear()) * 12 +
    today.getMonth() - start.getMonth();
  if (today.getDate() < start.getDate()) months -= 1;
  const years = Math.floor(months / 12);
  const remainingMonths = months % 12;
  if (years) return `${years} ano${years === 1 ? '' : 's'}${remainingMonths ? ` e ${remainingMonths} ${remainingMonths === 1 ? 'mês' : 'meses'}` : ''}`;
  if (remainingMonths) return `${remainingMonths} ${remainingMonths === 1 ? 'mês' : 'meses'}`;
  const days = Math.max(0, Math.floor((today - start) / 86400000));
  return `${days} ${days === 1 ? 'dia' : 'dias'}`;
}

function parseApiNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const number = Number(value.trim().replace(',', '.'));
  return Number.isFinite(number) ? number : null;
}

function collectIndicatorFields(value, prefix = '', fields = [], depth = 0) {
  if (depth > 4 || value === null || value === undefined) return fields;
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectIndicatorFields(item, `${prefix} ${index + 1}`.trim(), fields, depth + 1));
  } else if (typeof value === 'object') {
    for (const [key, nestedValue] of Object.entries(value)) {
      collectIndicatorFields(nestedValue, prefix ? `${prefix} ${key}` : key, fields, depth + 1);
    }
  } else if (value !== '') {
    fields.push({ label: prefix, value });
  }
  return fields;
}

function formatIndicatorNumber(value, maximumFractionDigits = 2) {
  const number = parseApiNumber(value);
  return number === null
    ? String(value ?? 'Não informado')
    : new Intl.NumberFormat('pt-BR', { maximumFractionDigits }).format(number);
}

function formatLifetimeMonths(value) {
  const totalMonths = parseApiNumber(value);
  if (totalMonths === null || totalMonths < 0) return String(value ?? 'Não informado');
  const months = Math.floor(totalMonths);
  const days = Math.floor((totalMonths - months) * 30);
  const monthText = `${months} ${months === 1 ? 'mês' : 'meses'}`;
  if (!days) return monthText;
  return `${monthText} e ${days} ${days === 1 ? 'dia' : 'dias'}`;
}

function formatBusinessIndicator(key, result, periodStart) {
  if (!result || result.error) {
    return { value: 'Não disponível', detail: result?.error || 'A API não retornou este indicador.' };
  }
  if (result.data === null || result.data === undefined) {
    return { value: 'Sem dados retornados', detail: 'A resposta da API não contém um valor.' };
  }

  if (key === 'ticket' && Array.isArray(result.data.Dados)) {
    const targetDate = periodStart ? new Date(periodStart) : null;
    const targetMonth = targetDate && !Number.isNaN(targetDate.getTime())
      ? `${targetDate.getUTCFullYear()}-${String(targetDate.getUTCMonth() + 1).padStart(2, '0')}`
      : null;
    const ticketData = result.data.Dados.find(item => {
      if (Number(item?.TipoVisualizacao) !== 1 || !item?.Competencia) return false;
      const competenceDate = new Date(item.Competencia);
      if (Number.isNaN(competenceDate.getTime())) return false;
      const competenceMonth =
        `${competenceDate.getUTCFullYear()}-${String(competenceDate.getUTCMonth() + 1).padStart(2, '0')}`;
      return !targetMonth || competenceMonth === targetMonth;
    });
    const amount = parseApiNumber(ticketData?.Valor ?? ticketData?.ValorTotal);
    if (amount === null) {
      return {
        value: 'Sem dados retornados',
        detail: `A API não retornou o ticket médio para ${targetMonth || 'a competência solicitada'}.`
      };
    }
    return {
      value: new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(amount),
      detail: ''
    };
  }

  const fields = collectIndicatorFields(result.data);
  if (!fields.length) {
    return { value: 'Sem dados retornados', detail: 'A resposta da API não contém um valor.' };
  }
  const labelKey = label => label.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const findField = pattern => fields.find(field => pattern.test(labelKey(field.label)));

  if (key === 'lifetime') {
    const months = findField(/mes|month/);
    const days = findField(/dia|day/);
    if (months && days) {
      const monthCount = parseApiNumber(months.value);
      const dayCount = parseApiNumber(days.value);
      const monthText = monthCount === null
        ? String(months.value)
        : `${Math.floor(monthCount)} ${Math.floor(monthCount) === 1 ? 'mês' : 'meses'}`;
      const integerDays = dayCount === null ? null : Math.floor(dayCount);
      const dayText = dayCount === null
        ? String(days.value)
        : `${integerDays} ${integerDays === 1 ? 'dia' : 'dias'}`;
      return { value: [monthText, dayText].filter(Boolean).join(' e '), detail: '' };
    }
    if (months) return { value: formatLifetimeMonths(months.value), detail: '' };
    if (days) {
      const dayCount = parseApiNumber(days.value);
      const integerDays = dayCount === null ? null : Math.floor(dayCount);
      return {
        value: dayCount === null
          ? String(days.value)
          : `${integerDays} ${integerDays === 1 ? 'dia' : 'dias'}`,
        detail: ''
      };
    }
  }

  const matchers = {
    ticket: [/ticket/, /media/, /valor/],
    atRisk: [/qtde|quantidade|total/, /risco|cliente/],
    churn: [/evasao|churn/, /percentual|taxa/, /valor/],
    lifetime: [/tempo|vida|lifetime/, /valor/]
  };
  const match = matchers[key].map(findField).find(Boolean);
  const selected = match || (fields.length === 1 ? fields[0] : null);
  if (!selected) {
    return {
      value: 'Dados recebidos',
      detail: fields.map(field =>
        `${indicatorFieldLabel(field.label)}: ${String(field.value)}`
      ).join(' · ')
    };
  }

  const number = parseApiNumber(selected.value);
  if (key === 'ticket' && number !== null) {
    return {
      value: new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(number),
      detail: ''
    };
  }
  if (key === 'churn' && number !== null) {
    return { value: `${formatIndicatorNumber(number)}%`, detail: '' };
  }
  if (key === 'lifetime' && number !== null) {
    return { value: formatLifetimeMonths(number), detail: '' };
  }
  return {
    value: key === 'atRisk' && number !== null
      ? formatIndicatorNumber(number, 0)
      : String(selected.value),
    detail: selected === fields[0] && fields.length > 1
      ? fields.slice(1).map(field =>
        `${indicatorFieldLabel(field.label)}: ${String(field.value)}`
      ).join(' · ')
      : ''
  };
}

function fitForActiveCount(activeCount) {
  if (!Number.isFinite(activeCount) || activeCount < 0 || activeCount > 999999999) {
    return 'Não informado';
  }
  if (activeCount <= 50) return 'Fit 1';
  if (activeCount <= 200) return 'Fit 2';
  if (activeCount <= 300) return 'Fit 3';
  if (activeCount <= 500) return 'Fit 4';
  if (activeCount <= 800) return 'Fit 5';
  return 'Fit 6';
}

function priceForActiveCount(activeCount, priceTable) {
  if (!Number.isFinite(activeCount) || activeCount < 0 || activeCount > 999999999) {
    return null;
  }
  const count = Math.ceil(activeCount);
  const row = priceTable.find(item => count >= item.Inicio && count <= item.Fim);
  return row && Number.isFinite(row.Valor) ? row.Valor : null;
}

function formatInvoiceMonth(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return 'Mês não informado';
  const dateParts = typeof value === 'string'
    ? value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
    : null;
  const monthYear = typeof value === 'string'
    ? value.trim().match(/^(\d{1,2})\/(\d{4})$/)
    : null;
  const date = dateParts
    ? new Date(Date.UTC(Number(dateParts[3]), Number(dateParts[2]) - 1, Number(dateParts[1])))
    : monthYear
      ? new Date(Date.UTC(Number(monthYear[2]), Number(monthYear[1]) - 1, 1))
      : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date);
}

function latestInvoices(invoices) {
  const datedInvoices = invoices.map((invoice, index) => {
    const value = invoice.MesAno;
    const dateParts = typeof value === 'string'
      ? value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
      : null;
    const monthYear = typeof value === 'string'
      ? value.trim().match(/^(\d{1,2})\/(\d{4})$/)
      : null;
    let timestamp = Number.NaN;
    if (value !== null && value !== undefined && value !== '') {
      if (dateParts) {
        timestamp = Date.UTC(Number(dateParts[3]), Number(dateParts[2]) - 1, Number(dateParts[1]));
      } else if (monthYear) {
        timestamp = Date.UTC(Number(monthYear[2]), Number(monthYear[1]) - 1, 1);
      } else {
        timestamp = new Date(value).getTime();
      }
    }
    return { invoice, index, timestamp };
  });
  if (datedInvoices.every(item => Number.isFinite(item.timestamp))) {
    datedInvoices.sort((first, second) =>
      second.timestamp - first.timestamp || first.index - second.index
    );
  }
  return datedInvoices.slice(0, 3).map(item => item.invoice);
}

function renderInvoices(invoices, errorMessage = '') {
  const list = document.getElementById('invoice-list');
  const invoiceStatus = document.getElementById('invoice-status');
  list.replaceChildren();
  invoiceStatus.textContent = errorMessage
    ? `Não foi possível carregar as faturas: ${errorMessage}`
    : '';
  invoiceStatus.className = `status${errorMessage ? ' error' : ''}`;
  invoiceStatus.hidden = !errorMessage;
  if (!invoices.length && !errorMessage) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Nenhuma mensalidade encontrada.';
    list.appendChild(empty);
    return;
  }
  if (!invoices.length) return;

  const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const countFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
  for (const invoice of latestInvoices(invoices)) {
    const row = document.createElement('div');
    row.className = 'invoice-item';
    const period = document.createElement('strong');
    period.className = 'invoice-period';
    period.textContent = formatInvoiceMonth(invoice.MesAno);
    row.appendChild(period);

    const activeCount = parseApiNumber(invoice.MediaClientes);
    const total = parseApiNumber(invoice.ValorTotal);
    const metrics = [
      ['Valor da fatura', total === null ? 'Não informado' : money.format(total)],
      ['Média de ativos', activeCount === null ? 'Não informado' : countFormat.format(activeCount)]
    ];
    const products = parseApiNumber(invoice.ValorProdutosAdicionais);
    if (products !== null) metrics.push(['Produtos adicionais', money.format(products)]);
    for (const [label, value] of metrics) {
      const metric = document.createElement('span');
      metric.className = 'invoice-metric';
      const metricValue = document.createElement('strong');
      metricValue.textContent = value;
      const metricLabel = document.createElement('small');
      metricLabel.textContent = label;
      metric.append(metricValue, metricLabel);
      row.appendChild(metric);
    }
    list.appendChild(row);
  }
}

function renderCustomerMetrics(base) {
  const normalizedBase = normalizeBaseRecord(base);
  const container = document.getElementById('customer-metrics');
  const latestInvoice = latestInvoices(normalizedBase.FaturasRecentes || [])[0] || null;
  const activeCount = latestInvoice
    ? parseApiNumber(latestInvoice.MediaClientes)
    : parseApiNumber(normalizedBase.QtdeClientesAtivos);
  const addons = parseApiNumber(firstDefined(
    latestInvoice?.ValorProdutosAdicionais,
    normalizedBase.ValorProdutosAdicionais
  ));
  const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const countFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
  const fit = fitForActiveCount(activeCount);
  const monthlyFee = priceForActiveCount(activeCount, normalizedBase.TabelaPrecoFit || []);
  const metrics = [
    ['Mensalidade', monthlyFee === null ? 'Indisponível' : money.format(monthlyFee)],
    ['FIT', fit || 'Não informado'],
    ['Modelo de operação', normalizedBase.ModeloOperacaoDescricao || 'Não informado'],
    ['Possui add-on?', addons === null
      ? 'Não informado'
      : addons > 0 ? `Sim · ${money.format(addons)}` : 'Não'],
    ['Em risco', yesNoUnknown(normalizedBase.EmAtencao)],
    [latestInvoice ? 'Média de ativos' : 'Clientes ativos',
      activeCount === null ? 'Não informado' : countFormat.format(activeCount)],
    ['Tempo de base', formatBaseTenure(normalizedBase.DataCriacao)],
    ['Multiunidade', yesNoUnknown(normalizedBase.UtilizaMultiUnidade)],
    ['Ativação', displayApiValue(normalizedBase.StatusAtivacao)],
    ['Realizou treinamento', yesNoUnknown(normalizedBase.RealizouTreinamento)]
  ];
  container.replaceChildren();
  for (const [label, value] of metrics) {
    const item = document.createElement('div');
    item.className = 'customer-metric';
    const metricLabel = document.createElement('span');
    metricLabel.className = 'customer-metric-label';
    metricLabel.textContent = label;
    const metricValue = document.createElement('strong');
    metricValue.className = 'customer-metric-value';
    metricValue.textContent = value;
    item.append(metricLabel, metricValue);
    container.appendChild(item);
  }
  const priceStatus = document.getElementById('price-status');
  priceStatus.textContent = normalizedBase.TabelaPrecoErro
    ? `Não foi possível consultar a tabela de preços: ${normalizedBase.TabelaPrecoErro}`
    : activeCount === null
      ? 'Não foi possível determinar o Fit sem a contagem de alunos ativos.'
      : monthlyFee === null
        ? 'A tabela atual não retornou preço para a faixa de alunos ativos deste cadastro.'
        : '';
  priceStatus.hidden = !priceStatus.textContent;
  document.getElementById('summary-period').textContent = latestInvoice
    ? `Referência: ${formatInvoiceMonth(latestInvoice.MesAno)}`
    : normalizedBase.FaturasErro
      ? `Não foi possível consultar faturas: ${normalizedBase.FaturasErro}`
      : activeCount !== null
        ? 'Exibindo os dados atuais do cadastro; histórico de faturas indisponível.'
        : 'Sem faturas para exibir uma referência mensal.';
}

function indicatorFieldLabel(value) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, character => character.toLocaleUpperCase('pt-BR'));
}

function resetBusinessIndicators(value = 'Carregando…') {
  for (const key of ['ticket', 'atRisk', 'churn', 'lifetime']) {
    document.getElementById(`indicator-${key === 'atRisk' ? 'at-risk' : key}`).textContent = value;
    const detail = document.getElementById(`indicator-${key === 'atRisk' ? 'at-risk' : key}-detail`);
    if (detail) detail.textContent = '';
  }
  const status = document.getElementById('indicators-status');
  status.className = 'status';
  status.textContent = '';
  status.hidden = true;
}

function renderBusinessIndicators(result) {
  const names = {
    ticket: 'Ticket médio',
    atRisk: 'Clientes em risco',
    churn: 'Churn',
    lifetime: 'Lifetime (LT)'
  };
  let hasErrors = false;
  for (const key of Object.keys(names)) {
    const indicator = formatBusinessIndicator(key, result.indicators?.[key], result.periodStart);
    const elementKey = key === 'atRisk' ? 'at-risk' : key;
    document.getElementById(`indicator-${elementKey}`).textContent = indicator.value;
    const detail = document.getElementById(`indicator-${elementKey}-detail`);
    if (detail) detail.textContent = indicator.detail;
    if (result.indicators?.[key]?.error) hasErrors = true;
  }
  document.getElementById('indicators-period').textContent =
    `Referência: ${result.period || 'mês anterior'}`;
  const status = document.getElementById('indicators-status');
  status.className = `status${hasErrors ? ' error' : ''}`;
  status.textContent = hasErrors
    ? 'Um ou mais indicadores não puderam ser carregados. Consulte o detalhe em cada indicador.'
    : '';
  status.hidden = !hasErrors;
}

async function loadBusinessIndicators() {
  const requestId = ++indicatorsRequestSequence;
  const cadastroId = selectedBase?.Id;
  if (!cadastroId) return;
  resetBusinessIndicators();
  const status = document.getElementById('indicators-status');
  status.textContent = 'Carregando indicadores…';
  status.hidden = false;
  try {
    const result = await send('business-indicators:list', { cadastroId });
    if (requestId !== indicatorsRequestSequence || Number(selectedBase?.Id) !== Number(cadastroId)) return;
    renderBusinessIndicators(result);
  } catch (error) {
    if (requestId !== indicatorsRequestSequence) return;
    for (const key of ['ticket', 'at-risk', 'churn', 'lifetime']) {
      document.getElementById(`indicator-${key}`).textContent = 'Não disponível';
      const detail = document.getElementById(`indicator-${key}-detail`);
      if (detail) detail.textContent = error.message;
    }
    status.className = 'status error';
    status.textContent = 'Não foi possível carregar os indicadores.';
    status.hidden = false;
  }
}

function resetNextfitPaySummary(statusText = 'Carregando…') {
  document.getElementById('nextfit-pay-usage').textContent = statusText;
  document.getElementById('nextfit-pay-period').textContent = '';
  document.getElementById('nextfit-pay-metrics').replaceChildren();
  const note = document.getElementById('nextfit-pay-note');
  if (note) {
    note.textContent = '';
    note.hidden = true;
  }
  const error = document.getElementById('nextfit-pay-error');
  error.textContent = '';
  error.hidden = true;
}

function appendNextfitPayMetric(container, label, result, renderValue) {
  const row = document.createElement('div');
  row.className = 'nextfit-pay-row';
  const term = document.createElement('dt');
  term.textContent = label;
  const description = document.createElement('dd');
  if (result?.error) {
    description.textContent = 'Não disponível';
    const error = document.createElement('small');
    error.className = 'nextfit-pay-row-error';
    error.textContent = result.error;
    description.appendChild(error);
  } else {
    renderValue(description, result?.data);
  }
  row.append(term, description);
  container.appendChild(row);
}

function renderNextfitPaySummary(result) {
  const usage = document.getElementById('nextfit-pay-usage');
  const period = document.getElementById('nextfit-pay-period');
  const metricsElement = document.getElementById('nextfit-pay-metrics');
  const note = document.getElementById('nextfit-pay-note');
  const error = document.getElementById('nextfit-pay-error');
  metricsElement.replaceChildren();
  note.hidden = true;
  error.hidden = true;
  error.textContent = '';
  period.textContent = result.period
    ? `Recuperação e recebimentos: ${result.period}`
    : '';

  if (result.usesNfp === false) {
    usage.textContent = 'Não';
    note.textContent = 'Este cadastro não utiliza Next Fit Pay.';
    note.hidden = false;
    return;
  }
  if (result.usesNfp !== true) {
    usage.textContent = 'Não verificado';
    const details = [
      ...Object.values(result.metrics || {}).map(metric => metric.error)
    ].filter(Boolean);
    error.textContent = details.length
      ? `Não foi possível confirmar o uso do Next Fit Pay: ${details.join(' · ')}`
      : 'A API não retornou dados suficientes para confirmar o uso do Next Fit Pay.';
    error.hidden = false;
    return;
  }

  usage.textContent = 'Sim';
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const showMoney = (element, value) => {
    element.textContent = typeof value === 'number' && Number.isFinite(value)
      ? currency.format(value)
      : 'Sem dados retornados';
  };
  const metrics = result.metrics || {};
  appendNextfitPayMetric(metricsElement, 'Saldo disponível', metrics.availableBalance, showMoney);
  appendNextfitPayMetric(metricsElement, 'Saldo futuro', metrics.futureBalance, showMoney);
  appendNextfitPayMetric(metricsElement, 'Recuperado pela inteligência de cobrança', metrics.collectionRecovery, showMoney);
  appendNextfitPayMetric(metricsElement, 'Recebimentos por método', metrics.receiptsByMethod, (element, rows) => {
    if (!Array.isArray(rows) || !rows.length) {
      element.textContent = 'Sem recebimentos no período';
      return;
    }
    const list = document.createElement('ul');
    list.className = 'nextfit-pay-method-list';
    const countFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
    for (const row of rows) {
      const item = document.createElement('li');
      const amount = typeof row.amount === 'number' && Number.isFinite(row.amount)
        ? currency.format(row.amount)
        : 'valor não informado';
      const count = typeof row.count === 'number' && Number.isFinite(row.count)
        ? ` · ${countFormat.format(row.count)} transações`
        : '';
      item.textContent = `${row.method || 'Método não informado'}: ${amount}${count}`;
      list.appendChild(item);
    }
    element.appendChild(list);
  });
}

async function loadNextfitPaySummary() {
  const cadastroId = selectedBase?.Id;
  if (!cadastroId) {
    resetNextfitPaySummary('Não selecionado');
    return;
  }
  const requestId = ++nextfitPayRequestSequence;
  resetNextfitPaySummary('Carregando…');
  try {
    const result = await send('pay:summary', { cadastroId });
    if (requestId !== nextfitPayRequestSequence ||
        Number(selectedBase?.Id) !== Number(cadastroId)) return;
    renderNextfitPaySummary(result);
  } catch (requestError) {
    if (requestId !== nextfitPayRequestSequence) return;
    renderNextfitPaySummary({
      usesNfp: null,
      markerError: requestError.message
    });
  }
}

function updateSelectedBase(base) {
  const normalizedBase = normalizeBaseRecord(base);
  const cadastroId = Number(normalizedBase.Id);
  const adminLink = document.getElementById('access-admin');
  if (Number.isSafeInteger(cadastroId) && cadastroId > 0) {
    adminLink.href = `https://adm.nextfit.com.br/cliente/${cadastroId}/cliente-faturamento`;
    adminLink.hidden = false;
    const sdrAdminLink = document.getElementById('sdr-access-admin');
    sdrAdminLink.href = adminLink.href;
    sdrAdminLink.hidden = false;
  } else {
    adminLink.removeAttribute('href');
    adminLink.hidden = true;
    const sdrAdminLink = document.getElementById('sdr-access-admin');
    sdrAdminLink.removeAttribute('href');
    sdrAdminLink.hidden = true;
  }
  document.getElementById('access-system').disabled = false;
  document.getElementById('sdr-access-system').disabled = false;
  document.getElementById('selected-name').textContent = apiName(normalizedBase);
  const priceTableName = displayApiValue(normalizedBase.TabelaPrecoNome);
  document.getElementById('selected-price-table').textContent = normalizedBase.TabelaPrecoNome
    ? `Tabela de preço: ${priceTableName}`
    : normalizedBase.TabelaPrecoNomeErro
      ? `Tabela de preço indisponível: ${normalizedBase.TabelaPrecoNomeErro}`
      : 'Tabela de preço não informada.';
  document.getElementById('selected-meta').textContent =
    `Cadastro ${normalizedBase.Id} · Unidade ${normalizedBase.CodigoUnidade}`;
  renderCustomerMetrics(normalizedBase);
  renderInvoices(normalizedBase.FaturasRecentes || [], normalizedBase.FaturasErro || '');
  document.getElementById('selected-view').hidden = false;
  loadNextfitPaySummary();
  loadSdrData();
}

function renderSdrFields(container, value, emptyMessage) {
  container.replaceChildren();
  const fields = collectIndicatorFields(value)
    .filter(field => field.label)
    .slice(0, 100);
  if (!fields.length) {
    const label = document.createElement('dt');
    label.textContent = 'Informação';
    const empty = document.createElement('dd');
    empty.textContent = emptyMessage;
    container.append(label, empty);
    return;
  }
  for (const field of fields) {
    const label = document.createElement('dt');
    label.textContent = indicatorFieldLabel(field.label);
    const valueElement = document.createElement('dd');
    valueElement.textContent = displayApiValue(field.value);
    container.append(label, valueElement);
  }
}

function renderSdrRecords(container, records, emptyMessage) {
  container.replaceChildren();
  if (!records.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = emptyMessage;
    container.appendChild(empty);
    return;
  }
  for (const record of records) {
    const details = document.createElement('details');
    details.className = 'sdr-record';
    const summary = document.createElement('summary');
    const title = firstDefined(
      record?.Nome,
      record?.Observacao,
      record?.Tipo,
      record?.Status,
      record?.DataCriacao,
      record?.Id
    );
    const titleText = displayApiValue(title);
    summary.textContent = titleText.length > 90 ? `${titleText.slice(0, 87)}…` : titleText;
    details.appendChild(summary);
    const fields = document.createElement('dl');
    fields.className = 'sdr-fields';
    renderSdrFields(fields, record, 'Nenhum detalhe disponível.');
    details.appendChild(fields);
    container.appendChild(details);
  }
}

function sdrRecordValue(record, paths, aliases) {
  return firstDefined(
    pickNestedValue(record, ...paths),
    deepFindValue(record, aliases)
  );
}

function renderSdrOwners(container, owners, errorMessage = '') {
  container.replaceChildren();
  if (!owners.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = errorMessage || 'Nenhum proprietário encontrado.';
    container.appendChild(empty);
    return;
  }
  for (const owner of owners) {
    const card = document.createElement('article');
    card.className = 'sdr-owner';
    const fields = [
      ['Nome', sdrRecordValue(owner, ['Nome', 'Dono.Nome', 'Proprietario.Nome'], ['nomedono', 'nomeproprietario', 'nome'])],
      ['Número', sdrRecordValue(owner, ['Telefone', 'Celular', 'NumeroTelefone', 'Dono.Telefone'], ['telefone', 'celular', 'numerotelefone'])],
      ['E-mail', sdrRecordValue(owner, ['Email', 'Dono.Email', 'Proprietario.Email'], ['email'])]
    ];
    for (const [label, value] of fields) {
      const line = document.createElement('p');
      const fieldLabel = document.createElement('strong');
      fieldLabel.textContent = `${label}: `;
      line.append(fieldLabel, document.createTextNode(displayApiValue(value)));
      card.appendChild(line);
    }
    container.appendChild(card);
  }
}

function sdrCodeValue(value) {
  if (value && typeof value === 'object') {
    return firstDefined(value.Id, value.Codigo, value.Value, value.IdTipo, value.CodigoTipo);
  }
  return value;
}

function sdrContractDate(value) {
  return value === undefined || value === null || value === ''
    ? 'Não informado'
    : formatSdrDate(value);
}

function renderSdrContracts(container, contracts, errorMessage = '') {
  container.replaceChildren();
  if (!contracts.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = errorMessage || 'Nenhum contrato encontrado.';
    container.appendChild(empty);
    return;
  }
  const contractTypes = new Map([
    ['1', 'Primeiro contrato'],
    ['2', 'Renovação'],
    ['4', 'Cessão'],
    ['6', 'Alterar licenças'],
    ['7', 'Alteração de plano']
  ]);
  const contractStatuses = new Map([
    ['3', 'Assinado'],
    ['4', 'Cancelado']
  ]);
  for (const contract of contracts) {
    const article = document.createElement('article');
    article.className = 'sdr-record sdr-contract';
    const heading = document.createElement('strong');
    heading.className = 'sdr-contract-heading';
    heading.textContent = `Contrato ${displayApiValue(contract?.Id)}`;
    article.appendChild(heading);

    const typeCode = sdrCodeValue(firstDefined(
      contract?.Tipo,
      pickNestedValue(contract, 'PreCadastro.TipoContrato')
    ));
    const statusCode = sdrCodeValue(contract?.Status);
    const typeLabel = contractTypes.get(String(typeCode)) || displayApiValue(typeCode);
    const statusLabel = contractStatuses.get(String(statusCode)) || displayApiValue(statusCode);
    const meta = document.createElement('div');
    meta.className = 'sdr-contract-meta';
    for (const [label, value] of [['Tipo', typeLabel], ['Status', statusLabel]]) {
      const item = document.createElement('span');
      const itemLabel = document.createElement('small');
      itemLabel.textContent = label;
      const itemValue = document.createElement('strong');
      itemValue.textContent = value;
      item.append(itemLabel, itemValue);
      meta.appendChild(item);
    }
    article.appendChild(meta);

    const signersValue = firstDefined(contract?.Signatarios, pickNestedValue(contract, 'Signatarios'));
    const signers = Array.isArray(signersValue) ? signersValue : signersValue ? [signersValue] : [];
    const signerNames = signers.map(signer =>
      sdrRecordValue(signer, ['Nome'], ['nome'])
    ).filter(value => value !== undefined && value !== null && value !== '');
    const signer = document.createElement('p');
    signer.className = 'sdr-contract-signers';
    signer.textContent = `Signatário${signerNames.length === 1 ? '' : 's'}: ${
      signerNames.length ? signerNames.map(displayApiValue).join(', ') : 'Não informado'
    }`;
    article.appendChild(signer);

    const footer = document.createElement('div');
    footer.className = 'sdr-contract-footer';
    const dates = document.createElement('div');
    dates.className = 'sdr-contract-dates';
    for (const [label, value] of [
      ['Data de criação', sdrContractDate(contract?.DataCriacao)],
      ['Data de assinatura', sdrContractDate(contract?.DataAssinatura)]
    ]) {
      const dateItem = document.createElement('div');
      dateItem.className = 'sdr-contract-date';
      const dateLabel = document.createElement('small');
      dateLabel.textContent = label;
      const dateValue = document.createElement('strong');
      dateValue.textContent = value;
      dateItem.append(dateLabel, dateValue);
      dates.appendChild(dateItem);
    }
    footer.appendChild(dates);

    const documentUrl = contract?.UrlDocAssinadoAutentique;
    let signedLink;
    try {
      const url = new URL(documentUrl);
      if (url.protocol === 'https:') {
        signedLink = document.createElement('a');
        signedLink.className = 'primary sdr-contract-link';
        signedLink.href = url.href;
        signedLink.target = '_blank';
        signedLink.rel = 'noopener noreferrer';
        signedLink.textContent = 'Abrir contrato assinado';
      }
    } catch {
      signedLink = null;
    }
    if (!signedLink) {
      signedLink = document.createElement('button');
      signedLink.className = 'secondary sdr-contract-link';
      signedLink.type = 'button';
      signedLink.disabled = true;
      signedLink.textContent = 'Contrato assinado indisponível';
    }
    footer.appendChild(signedLink);
    article.appendChild(footer);
    container.appendChild(article);
  }
}

function renderSdrObservations(container, observations, errorMessage = '') {
  container.replaceChildren();
  if (!observations.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = errorMessage || 'Nenhuma observação encontrada.';
    container.appendChild(empty);
    return;
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cutoff = new Date(today);
  cutoff.setDate(1);
  cutoff.setMonth(cutoff.getMonth() - 6);
  cutoff.setDate(Math.min(today.getDate(), new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate()));
  const recent = [];
  const older = [];
  for (const observation of observations) {
    const date = parseSdrDate(sdrRecordValue(observation, ['DataCriacao'], ['datacriacao']));
    (date && date < cutoff ? older : recent).push(observation);
  }
  for (const observation of recent) renderSdrObservation(container, observation);
  if (older.length) {
    const archive = document.createElement('details');
    archive.className = 'sdr-observation-archive';
    const summary = document.createElement('summary');
    summary.textContent = `Observações anteriores a 6 meses (${older.length})`;
    archive.appendChild(summary);
    for (const observation of older) renderSdrObservation(archive, observation);
    container.appendChild(archive);
  }
}

function renderSdrObservation(container, observation) {
  const text = sdrRecordValue(observation, ['Observacao'], ['observacao']);
  const user = sdrRecordValue(
    observation,
    ['UsuarioCriacao.Nome'],
    ['usuariocriacaonome', 'nomeusuariocriacao']
  );
  const date = sdrRecordValue(observation, ['DataCriacao'], ['datacriacao']);
  const { firstParagraph, remainingText } = splitSdrObservationText(text);
  const card = document.createElement('article');
  card.className = 'sdr-record';
  const preview = document.createElement('p');
  preview.className = 'sdr-observation-preview';
  preview.textContent = firstParagraph;
  card.appendChild(preview);
  const fields = document.createElement('dl');
  fields.className = 'sdr-fields';
  for (const [label, value] of [
    ['Criado por', displayApiValue(user)],
    ['Data de criação', date ? formatSdrDate(date) : 'Não informado']
  ]) {
    const fieldLabel = document.createElement('dt');
    fieldLabel.textContent = label;
    const fieldValue = document.createElement('dd');
    fieldValue.textContent = value;
    fields.append(fieldLabel, fieldValue);
  }
  card.appendChild(fields);
  if (remainingText) {
    const details = document.createElement('details');
    details.className = 'sdr-observation-more';
    const summary = document.createElement('summary');
    summary.textContent = 'Ver restante da observação';
    const remainder = document.createElement('p');
    remainder.className = 'sdr-observation-content';
    remainder.textContent = remainingText;
    details.append(summary, remainder);
    card.appendChild(details);
  }
  container.appendChild(card);
}

function splitSdrObservationText(value) {
  const text = typeof value === 'string' ? value.trim() : displayApiValue(value);
  const paragraphs = text.split(/\r?\n[ \t]*\r?\n+/).map(paragraph => paragraph.trim()).filter(Boolean);
  return {
    firstParagraph: paragraphs.shift() || 'Não informado',
    remainingText: paragraphs.join('\n\n')
  };
}

function parseSdrDate(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  const brazilianDate = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const monthYear = text.match(/^(\d{1,2})\/(\d{4})$/);
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let date;
  if (brazilianDate) {
    date = new Date(Number(brazilianDate[3]), Number(brazilianDate[2]) - 1, Number(brazilianDate[1]));
  } else if (monthYear) {
    date = new Date(Number(monthYear[2]), Number(monthYear[1]) - 1, 1);
  } else if (isoDate) {
    date = new Date(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3]));
  } else {
    const parsedDate = new Date(value);
    if (Number.isNaN(parsedDate.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric'
    }).formatToParts(parsedDate);
    const part = type => Number(parts.find(item => item.type === type)?.value);
    date = new Date(part('year'), part('month') - 1, part('day'));
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatSdrDate(value) {
  const date = parseSdrDate(value);
  if (!date) return displayApiValue(value);
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(date);
}

function renderSdrData(result) {
  const sections = [
    ['loyalty', 'fidelidade'],
    ['invoices', 'faturas'],
    ['owners', 'proprietário'],
    ['contracts', 'contratos'],
    ['observations', 'observações']
  ];
  const errors = [];
  for (const [key, label] of sections) {
    if (result[key]?.error) errors.push(`${label}: ${result[key].error}`);
  }

  const loyalty = result.loyalty?.data;
  const loyaltyDate = deepFindValue(loyalty, [
    'DataFidelidade',
    'DataFidelizacao',
    'DataInicioFidelidade'
  ]) ?? deepFindValue(loyalty, ['Fidelidade']);
  const resolvedLoyaltyDate = loyaltyDate && typeof loyaltyDate === 'object'
    ? deepFindValue(loyaltyDate, ['DataFidelidade', 'DataFidelizacao', 'DataInicio', 'DataInicioFidelidade'])
    : loyaltyDate;
  document.getElementById('sdr-loyalty-date').textContent = loyaltyDate === undefined
    ? 'Não informado'
    : formatSdrDate(resolvedLoyaltyDate ?? loyaltyDate);
  if (result.loyalty?.error) {
    document.getElementById('sdr-loyalty-date').textContent = 'Não disponível';
  }

  const invoices = result.invoices?.data || [];
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const upcomingInvoices = invoices
    .map(invoice => {
      const dateValue = firstDefined(
        invoice?.DataVencimento,
        invoice?.DataProximaFatura,
        invoice?.DataProximoFaturamento,
        deepFindValue(invoice, ['datavencimento', 'dataproximafatura', 'dataproximofaturamento']),
        invoice?.MesAno
      );
      return { invoice, dateValue, date: parseSdrDate(dateValue) };
    })
    .filter(item => item.date && item.date >= now)
    .sort((first, second) => first.date - second.date);
  const nextInvoice = upcomingInvoices[0];
  document.getElementById('sdr-next-invoice-date').textContent = result.invoices?.error
    ? 'Não disponível'
    : nextInvoice ? formatSdrDate(nextInvoice.dateValue) : 'Em dia';
  renderSdrOwners(
    document.getElementById('sdr-owners'),
    result.owners?.data || [],
    result.owners?.error || 'Nenhum proprietário encontrado.'
  );
  renderSdrContracts(
    document.getElementById('sdr-contracts'),
    result.contracts?.data || [],
    result.contracts?.error || 'Nenhum contrato encontrado.'
  );
  renderSdrObservations(
    document.getElementById('sdr-observations'),
    result.observations?.data || [],
    result.observations?.error || 'Nenhuma observação encontrada.'
  );
  const status = document.getElementById('sdr-status');
  status.className = `status${errors.length ? ' error' : ' success'}`;
  status.textContent = errors.length
    ? `Alguns dados não puderam ser carregados: ${errors.join(' · ')}`
    : 'Dados SDR atualizados.';
  status.hidden = false;
}

function resetSdrView(message = '') {
  sdrRequestSequence += 1;
  document.getElementById('sdr-access-admin').removeAttribute('href');
  document.getElementById('sdr-access-admin').hidden = true;
  document.getElementById('sdr-access-system').disabled = true;
  const accessStatus = document.getElementById('sdr-access-status');
  accessStatus.hidden = true;
  accessStatus.textContent = '';
  document.getElementById('sdr-description').textContent = selectedBase?.Id
    ? `Cadastro ${selectedBase.Id}`
    : 'Selecione um cadastro para consultar os dados.';
  const status = document.getElementById('sdr-status');
  status.className = 'status';
  status.textContent = message;
  status.hidden = !message;
  document.getElementById('sdr-loyalty-date').textContent = message ? 'Carregando…' : 'Não informado';
  document.getElementById('sdr-next-invoice-date').textContent = message ? 'Carregando…' : 'Não informado';
  for (const id of ['sdr-owners', 'sdr-contracts', 'sdr-observations']) {
    document.getElementById(id).replaceChildren();
  }
}

async function loadSdrData() {
  const cadastroId = selectedBase?.Id;
  const description = document.getElementById('sdr-description');
  const status = document.getElementById('sdr-status');
  if (!cadastroId) {
    resetSdrView();
    return;
  }
  const requestId = ++sdrRequestSequence;
  description.textContent = `Cadastro ${cadastroId}`;
  status.className = 'status';
  status.textContent = 'Carregando dados SDR…';
  status.hidden = false;
  document.getElementById('sdr-loyalty-date').textContent = 'Carregando…';
  document.getElementById('sdr-next-invoice-date').textContent = 'Carregando…';
  try {
    const result = await send('sdr:list', { cadastroId });
    if (requestId !== sdrRequestSequence || Number(selectedBase?.Id) !== Number(cadastroId)) return;
    renderSdrData(result);
  } catch (error) {
    if (requestId !== sdrRequestSequence) return;
    status.className = 'status error';
    status.textContent = error.message;
    status.hidden = false;
    document.getElementById('sdr-loyalty-date').textContent = 'Não disponível';
    document.getElementById('sdr-next-invoice-date').textContent = 'Não disponível';
  }
}

function resetObservationForm() {
  observationRequestSequence += 1;
  observationReadyCadastroId = null;
  const prepareButton = document.getElementById('prepare-observation');
  prepareButton.disabled = false;
  prepareButton.textContent = 'Criar observação';
  document.getElementById('observation-form').hidden = true;
  document.getElementById('observation-form').reset();
  document.getElementById('observation-text').value = OBSERVATION_PRESETS['Contato inicial'];
  document.getElementById('observation-type').replaceChildren(
    new Option('Carregando…', '')
  );
  document.getElementById('observation-type').disabled = true;
  const sdrPrepareButton = document.getElementById('sdr-prepare-observation');
  sdrPrepareButton.disabled = false;
  sdrPrepareButton.textContent = 'Criar observação';
  const sdrForm = document.getElementById('sdr-observation-form');
  sdrForm.hidden = true;
  sdrForm.reset();
  document.getElementById('sdr-observation-text').value = OBSERVATION_PRESETS['Contato inicial'];
  document.getElementById('sdr-observation-type').replaceChildren(
    new Option('Carregando…', '')
  );
  document.getElementById('sdr-observation-type').disabled = true;
  const status = document.getElementById('observation-status');
  status.hidden = true;
  status.textContent = '';
  const sdrStatus = document.getElementById('sdr-observation-status');
  sdrStatus.hidden = true;
  sdrStatus.textContent = '';
}

function renderMatches(bases, statusHandler = showStatus) {
  for (const container of [matchesElement, sdrMatchesElement]) {
    container.replaceChildren();
    if (!bases.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'Nenhum cadastro encontrado para esse telefone ou e-mail.';
      container.appendChild(empty);
      continue;
    }
    for (const base of bases) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'match-button';
      const title = document.createElement('span');
      title.textContent = apiName(base);
      const details = document.createElement('small');
      details.textContent = `Cadastro ${base.Id ?? ''} · Unidade ${base.CodigoUnidade ?? ''} · ${base.Email || ''}`;
      button.append(title, details);
      button.addEventListener('click', () => selectBase(base, statusHandler));
      container.appendChild(button);
    }
  }
}

async function selectBase(base, statusHandler = showStatus) {
  const requestId = ++selectionSequence;
  indicatorsRequestSequence += 1;
  nextfitPayRequestSequence += 1;
  resetNextfitPaySummary();
  resetObservationForm();
  resetBusinessIndicators();
  document.getElementById('indicators-period').textContent = 'Indicadores do mês anterior';
  clearStatus();
  selectedBase = base;
  resetSdrView('Carregando dados SDR…');
  document.getElementById('selected-view').hidden = false;
  document.getElementById('selected-name').textContent = apiName(base);
  document.getElementById('selected-price-table').textContent = 'Carregando tabela de preço…';
  document.getElementById('selected-meta').textContent =
    `Cadastro ${base.Id} · Unidade ${base.CodigoUnidade}`;
  document.getElementById('access-admin').removeAttribute('href');
  document.getElementById('access-admin').hidden = true;
  document.getElementById('sdr-access-admin').removeAttribute('href');
  document.getElementById('sdr-access-admin').hidden = true;
  document.getElementById('access-system').disabled = true;
  document.getElementById('sdr-access-system').disabled = true;
  document.getElementById('customer-metrics').replaceChildren();
  document.getElementById('summary-period').textContent = 'Carregando dados do cliente…';
  const priceStatus = document.getElementById('price-status');
  priceStatus.className = 'status';
  priceStatus.textContent = 'Carregando dados do novo contato…';
  priceStatus.hidden = false;
  const invoiceList = document.getElementById('invoice-list');
  invoiceList.replaceChildren();
  const invoiceStatus = document.getElementById('invoice-status');
  invoiceStatus.className = 'status';
  invoiceStatus.textContent = 'Carregando faturas…';
  invoiceStatus.hidden = false;
  document.getElementById('indicators-period').textContent = 'Carregando indicadores…';
  const indicatorsStatus = document.getElementById('indicators-status');
  indicatorsStatus.className = 'status';
  indicatorsStatus.textContent = 'Carregando indicadores…';
  indicatorsStatus.hidden = false;
  statusHandler('Carregando dados financeiros do cadastro…');
  try {
    const data = await send('dashboard:base:select', { cadastro: base, conversationId });
    if (requestId !== selectionSequence) return;
    selectedBase = data.base;
    updateSelectedBase(selectedBase);
    loadBusinessIndicators();
    statusHandler('Dados do cliente atualizados.', 'success');
  } catch (error) {
    if (requestId === selectionSequence) {
      document.getElementById('selected-price-table').textContent = 'Tabela de preço não disponível.';
      document.getElementById('summary-period').textContent = 'Dados financeiros indisponíveis.';
      priceStatus.className = 'status error';
      priceStatus.textContent = `Não foi possível carregar os dados do cadastro: ${error.message}`;
      priceStatus.hidden = false;
      invoiceStatus.className = 'status error';
      invoiceStatus.textContent = `Não foi possível carregar as faturas: ${error.message}`;
      invoiceStatus.hidden = false;
      document.getElementById('indicators-period').textContent = 'Indicadores indisponíveis.';
      statusHandler(error.message, 'error');
      resetBusinessIndicators('Não disponível');
      indicatorsStatus.className = 'status error';
      indicatorsStatus.textContent = 'Não foi possível carregar os indicadores.';
      indicatorsStatus.hidden = false;
      for (const key of ['ticket', 'at-risk', 'churn', 'lifetime']) {
        const detail = document.getElementById(`indicator-${key}-detail`);
        if (detail) detail.textContent = error.message;
      }
    }
  } finally {
    if (requestId === selectionSequence) {
      document.getElementById('access-system').disabled = false;
      document.getElementById('sdr-access-system').disabled = false;
    }
  }
}

async function searchBases(value, {
  automatic = false,
  form = document.getElementById('search-form'),
  statusHandler = showStatus
} = {}) {
  const query = normalizedSearchValue(value);
  const isPhone = /^[\d\s().+-]+$/.test(query) && /^\d{10,13}$/.test(normalizedPhone(query));
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(query);
  const requestId = ++searchSequence;
  matchesElement.replaceChildren();
  sdrMatchesElement.replaceChildren();
  if (statusHandler === showSdrSearchStatus) showSdrSearchStatus('');
  setBusy(document.getElementById('search-form'), false);
  setBusy(document.getElementById('sdr-search-form'), false);
  if (!isPhone && !isEmail) {
    if (automatic) {
      statusHandler('Não consegui identificar o telefone na conversa. Informe o telefone com DDD para pesquisar.');
      return;
    }
    throw new Error('Informe um telefone com DDD ou um e-mail válido.');
  }
  const searchValue = isPhone ? normalizedPhone(query) : query;
  searchInput.value = searchValue;
  sdrSearchInput.value = searchValue;
  setBusy(form, true, 'Buscando…');
  if (automatic) {
    statusHandler(`Pesquisando ${isEmail ? 'o e-mail' : 'o telefone'} ${searchValue}…`);
  }
  try {
    const bases = await send('base:search', { query: searchValue });
    if (requestId !== searchSequence) return;
    renderMatches(bases, statusHandler);
    if (bases.length === 1) {
      await selectBase(bases[0], statusHandler);
      return;
    }
    statusHandler(
      bases.length
        ? `${bases.length} cadastros encontrados. Selecione a unidade correta.`
        : 'Nenhum cadastro encontrado para esse telefone ou e-mail.',
      bases.length ? 'success' : ''
    );
  } catch (error) {
    if (requestId === searchSequence) statusHandler(error.message, 'error');
  } finally {
    if (requestId === searchSequence) setBusy(form, false);
  }
}

function resetCustomerContext(phone, id) {
  customerPhone = normalizedPhone(phone);
  conversationId = typeof id === 'string' ? id.slice(0, 120) : '';
  selectionSequence += 1;
  searchSequence += 1;
  indicatorsRequestSequence += 1;
  resetObservationForm();
  selectedBase = null;
  loadSdrData();
  setBusy(document.getElementById('search-form'), false);
  setBusy(document.getElementById('sdr-search-form'), false);
  document.getElementById('selected-view').hidden = true;
  matchesElement.replaceChildren();
  sdrMatchesElement.replaceChildren();
  searchInput.value = customerPhone;
  sdrSearchInput.value = customerPhone;
  showSdrSearchStatus('');
  if (customerPhone && !workspaceView.hidden) {
    searchBases(customerPhone, {
      automatic: true,
      statusHandler: activeSearchStatusHandler()
    });
  } else if (!workspaceView.hidden) {
    showStatus('Selecione uma conversa com telefone visível ou informe o telefone ou e-mail do cliente.');
  }
}

function showAgendaStatus(message, kind = 'error') {
  const status = document.getElementById('agenda-status');
  status.textContent = message;
  status.className = `status ${kind}`;
  status.hidden = !message;
}

function setCalendarConnectionUi(connected) {
  googleCalendarConnected = connected;
  document.getElementById('connect-google-calendar').textContent = connected
    ? 'Reconectar Google'
    : 'Entrar com Google';
  document.getElementById('google-calendar-select-label').hidden = !connected;
  document.getElementById('refresh-google-calendar').hidden = !connected;
  document.getElementById('disconnect-google-calendar').hidden = !connected;
  document.getElementById('agenda-description').textContent = connected
    ? 'Agenda conectada à sua conta Google.'
    : 'Entre com sua conta Google para carregar as agendas disponíveis.';
}

async function getGoogleAccessToken(interactive) {
  const result = await chrome.identity.getAuthToken({ interactive });
  const token = typeof result === 'string' ? result : result?.token;
  if (typeof token !== 'string' || !token) {
    throw new Error('O Google não retornou um token de acesso.');
  }
  googleCalendarToken = token;
  return token;
}

async function requestGoogleCalendarApi(url) {
  let token = googleCalendarToken || await getGoogleAccessToken(false);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (response.status === 401 && attempt === 0) {
      await chrome.identity.removeCachedAuthToken({ token });
      googleCalendarToken = '';
      try {
        token = await getGoogleAccessToken(false);
      } catch {
        throw new Error('A sessão do Google expirou. Clique em “Reconectar Google”.');
      }
      continue;
    }

    const responseText = await response.text();
    let data = {};
    if (responseText) {
      try {
        data = JSON.parse(responseText);
      } catch {
        if (response.ok) throw new Error('O Google retornou uma resposta inválida para a agenda.');
      }
    }
    if (!response.ok) {
      const message = data.error?.message ||
        `A API do Google Calendar respondeu com o código ${response.status}.`;
      throw new Error(message);
    }
    return data;
  }
  throw new Error('Não foi possível renovar a sessão do Google.');
}

async function getGoogleCalendars() {
  const calendars = [];
  let pageToken = '';
  do {
    const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
    url.searchParams.set('maxResults', '250');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const page = await requestGoogleCalendarApi(url.toString());
    calendars.push(...(page.items || []));
    pageToken = page.nextPageToken || '';
  } while (pageToken);
  return calendars.sort((left, right) =>
    Number(Boolean(right.primary)) - Number(Boolean(left.primary)) ||
    String(left.summary || '').localeCompare(String(right.summary || ''), 'pt-BR')
  );
}

function getLocalDayRange() {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString(), today };
}

function formatCalendarEventTime(event) {
  if (event.start?.date) return 'Dia inteiro';
  const start = new Date(event.start?.dateTime);
  const end = new Date(event.end?.dateTime);
  if (Number.isNaN(start.getTime())) return 'Horário não informado';
  const formatter = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const startText = formatter.format(start);
  return Number.isNaN(end.getTime()) ? startText : `${startText}–${formatter.format(end)}`;
}

function formatCalendarDateTime(value) {
  if (!value) return '';
  if (value.date) {
    const dateParts = value.date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!dateParts) return `${value.date} (dia inteiro)`;
    const date = new Date(Number(dateParts[1]), Number(dateParts[2]) - 1, Number(dateParts[3]));
    return `${new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long' }).format(date)} (dia inteiro)`;
  }
  const date = new Date(value.dateTime);
  if (Number.isNaN(date.getTime())) return '';
  const options = { dateStyle: 'short', timeStyle: 'short' };
  if (value.timeZone) options.timeZone = value.timeZone;
  return new Intl.DateTimeFormat('pt-BR', options).format(date);
}

function appendCalendarDetail(details, label, value) {
  if (value === undefined || value === null || value === '') return;
  const term = document.createElement('dt');
  term.textContent = label;
  const description = document.createElement('dd');
  if (typeof value === 'string') {
    description.textContent = value;
  } else {
    description.appendChild(value);
  }
  details.append(term, description);
}

function createCalendarLink(url, label) {
  if (!url) return null;
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'https:') return null;
  const link = document.createElement('a');
  link.href = parsedUrl.toString();
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = label;
  return link;
}

function getCalendarSchedulingInfo(description) {
  if (typeof description !== 'string') return {};
  const lines = description.split(/\r?\n/);
  const scheduledBy = lines
    .map(line => line.match(/^[ \t]*Agendado[ \t]+por[ \t]*::[ \t]*(.+?)[ \t]*$/i))
    .find(Boolean)?.[1];
  const hubspotUrl = lines
    .map(line => line.match(/^[ \t]*Link[ \t]+Hubspot[ \t]*::[ \t]*(https:\/\/\S+)[ \t]*$/i))
    .find(Boolean)?.[1];
  return { scheduledBy, hubspotUrl };
}

function createCalendarSchedulingDetails(event) {
  const { scheduledBy, hubspotUrl } = getCalendarSchedulingInfo(event.description);
  if (!scheduledBy && !hubspotUrl) return null;
  const details = document.createElement('dl');
  details.className = 'calendar-event-scheduling';
  appendCalendarDetail(details, 'Agendado por', scheduledBy);
  if (hubspotUrl) {
    const link = createCalendarLink(hubspotUrl, 'Abrir no HubSpot');
    if (!link) {
      appendCalendarDetail(details, 'Link Hubspot', 'Link inválido');
    } else {
      appendCalendarDetail(details, 'Link Hubspot', link);
    }
  }
  return details;
}

function formatCalendarPerson(person) {
  if (!person) return '';
  return [person.displayName, person.email].filter(Boolean).join(' — ');
}

function createCalendarEventDetails(event) {
  const disclosure = document.createElement('details');
  disclosure.className = 'calendar-event-details';
  const summary = document.createElement('summary');
  summary.textContent = 'Ver todos os detalhes';
  disclosure.appendChild(summary);
  const details = document.createElement('dl');
  details.className = 'calendar-event-detail-list';

  appendCalendarDetail(details, 'Início', formatCalendarDateTime(event.start));
  appendCalendarDetail(details, 'Término', formatCalendarDateTime(event.end));
  appendCalendarDetail(details, 'Descrição', event.description);
  appendCalendarDetail(details, 'Local', event.location);
  appendCalendarDetail(details, 'Organizador', formatCalendarPerson(event.organizer));
  appendCalendarDetail(details, 'Criado por', formatCalendarPerson(event.creator));

  if (event.attendees?.length || event.attendeesOmitted) {
    const attendees = document.createElement('ul');
    attendees.className = 'calendar-event-attendees';
    const responseLabels = {
      accepted: 'Aceito',
      declined: 'Recusado',
      tentative: 'Talvez',
      needsAction: 'Sem resposta'
    };
    for (const attendee of event.attendees) {
      const item = document.createElement('li');
      const name = formatCalendarPerson(attendee) || '(Convidado sem identificação)';
      const response = responseLabels[attendee.responseStatus] || attendee.responseStatus;
      const comment = attendee.comment ? ` — ${attendee.comment}` : '';
      const additionalGuests = attendee.additionalGuests
        ? ` (+${attendee.additionalGuests} acompanhante${attendee.additionalGuests === 1 ? '' : 's'})`
        : '';
      item.textContent = `${name}${response ? ` — ${response}` : ''}${attendee.optional ? ' (opcional)' : ''}${additionalGuests}${comment}`;
      attendees.appendChild(item);
    }
    if (event.attendeesOmitted) {
      const omitted = document.createElement('li');
      omitted.textContent = 'A lista de convidados foi parcialmente omitida pelo Google.';
      attendees.appendChild(omitted);
    }
    appendCalendarDetail(details, 'Convidados', attendees);
  }

  const conferenceLinks = (event.conferenceData?.entryPoints || [])
    .map(entryPoint => {
      const link = createCalendarLink(
        entryPoint.uri,
        entryPoint.label || entryPoint.type || 'Abrir reunião'
      );
      if (link && entryPoint.pin) link.textContent += ` (PIN: ${entryPoint.pin})`;
      return link;
    })
    .filter(Boolean);
  if (conferenceLinks.length) {
    const list = document.createElement('ul');
    list.className = 'calendar-event-links';
    for (const link of conferenceLinks) {
      const item = document.createElement('li');
      item.appendChild(link);
      list.appendChild(item);
    }
    appendCalendarDetail(details, 'Videoconferência', list);
  } else if (event.hangoutLink) {
    appendCalendarDetail(
      details,
      'Videoconferência',
      createCalendarLink(event.hangoutLink, 'Entrar na reunião')
    );
  }

  const statusLabels = {
    confirmed: 'Confirmado',
    tentative: 'Provisório',
    cancelled: 'Cancelado'
  };
  appendCalendarDetail(details, 'Status', statusLabels[event.status] || event.status);
  appendCalendarDetail(details, 'Visibilidade', event.visibility);
  appendCalendarDetail(details, 'Tipo', event.eventType);
  appendCalendarDetail(details, 'Disponibilidade', event.transparency);
  appendCalendarDetail(details, 'Série recorrente', event.recurringEventId ? 'Sim' : '');
  appendCalendarDetail(
    details,
    'Regras de recorrência',
    event.recurrence?.length ? event.recurrence.join('\n') : ''
  );
  const guestSettings = [
    ['Convidados podem convidar outras pessoas', event.guestsCanInviteOthers],
    ['Convidados podem modificar o evento', event.guestsCanModify],
    ['Convidados podem ver outros convidados', event.guestsCanSeeOtherGuests]
  ]
    .filter(([, value]) => typeof value === 'boolean')
    .map(([label, value]) => `${label}: ${value ? 'Sim' : 'Não'}`)
    .join('\n');
  appendCalendarDetail(details, 'Permissões dos convidados', guestSettings);
  appendCalendarDetail(
    details,
    'Lembretes',
    event.reminders?.useDefault
      ? 'Padrão da agenda'
      : (event.reminders?.overrides || [])
        .map(reminder => `${reminder.minutes} min antes (${reminder.method})`)
        .join(', ')
  );

  if (event.attachments?.length) {
    const attachments = document.createElement('ul');
    attachments.className = 'calendar-event-links';
    for (const attachment of event.attachments) {
      const item = document.createElement('li');
      const link = createCalendarLink(
        attachment.fileUrl,
        attachment.title || 'Abrir anexo'
      );
      if (link) {
        item.appendChild(link);
      } else {
        item.textContent = attachment.title || 'Anexo';
      }
      attachments.appendChild(item);
    }
    appendCalendarDetail(details, 'Anexos', attachments);
  }

  if (event.source?.title || event.source?.url) {
    appendCalendarDetail(
      details,
      'Origem',
      createCalendarLink(event.source.url, event.source.title || event.source.url) ||
        event.source.title ||
        event.source.url
    );
  }
  const rawDetails = document.createElement('details');
  rawDetails.className = 'calendar-event-raw-details';
  const rawSummary = document.createElement('summary');
  rawSummary.textContent = 'Dados completos do evento';
  const rawContent = document.createElement('pre');
  rawContent.textContent = JSON.stringify(event, null, 2);
  rawDetails.append(rawSummary, rawContent);
  appendCalendarDetail(details, 'Informações adicionais', rawDetails);

  const eventLink = createCalendarLink(event.htmlLink, 'Abrir no Google Calendar');
  appendCalendarDetail(details, 'Evento', eventLink);
  if (details.children.length) disclosure.appendChild(details);
  return disclosure;
}

function renderCalendarEvents(events) {
  const list = document.getElementById('calendar-events');
  list.replaceChildren();
  const visibleEvents = events.filter(event => event.status !== 'cancelled');
  if (!visibleEvents.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Nenhum compromisso para hoje nesta agenda.';
    list.appendChild(empty);
    return;
  }

  for (const event of visibleEvents) {
    const item = document.createElement('article');
    item.className = 'calendar-event';
    const time = document.createElement('time');
    time.className = 'calendar-event-time';
    time.textContent = formatCalendarEventTime(event);
    const content = document.createElement('div');
    content.className = 'calendar-event-content';
    const title = createCalendarLink(event.htmlLink, event.summary || '(Sem título)') ||
      document.createElement('strong');
    title.className = 'calendar-event-title';
    if (title.tagName !== 'A') title.textContent = event.summary || '(Sem título)';
    content.appendChild(title);
    if (event.location) {
      const location = document.createElement('p');
      location.className = 'calendar-event-location';
      location.textContent = event.location;
      content.appendChild(location);
    }
    const schedulingDetails = createCalendarSchedulingDetails(event);
    if (schedulingDetails) content.appendChild(schedulingDetails);
    content.appendChild(createCalendarEventDetails(event));
    item.append(time, content);
    list.appendChild(item);
  }
}

async function loadCalendarEvents() {
  if (!googleCalendarId) return;
  const { start, end, today } = getLocalDayRange();
  const date = document.getElementById('calendar-date');
  date.textContent = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full' }).format(today);
  date.hidden = false;
  const events = [];
  let pageToken = '';
  do {
    const url = new URL(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(googleCalendarId)}/events`
    );
    url.searchParams.set('timeMin', start);
    url.searchParams.set('timeMax', end);
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('orderBy', 'startTime');
    url.searchParams.set('maxResults', '2500');
    url.searchParams.set('maxAttendees', '250');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const data = await requestGoogleCalendarApi(url.toString());
    events.push(...(data.items || []));
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  renderCalendarEvents(events);
}

async function loadGoogleCalendar(interactive = false) {
  const select = document.getElementById('google-calendar-select');
  select.disabled = true;
  try {
    if (!googleCalendarToken) await getGoogleAccessToken(interactive);
    googleCalendars = await getGoogleCalendars();
    if (!googleCalendars.length) {
      throw new Error('Sua conta Google não possui agendas disponíveis.');
    }
    const saved = await chrome.storage.local.get(GOOGLE_CALENDAR_ID_KEY);
    googleCalendarId = googleCalendars.some(calendar => calendar.id === saved[GOOGLE_CALENDAR_ID_KEY])
      ? saved[GOOGLE_CALENDAR_ID_KEY]
      : (googleCalendars.find(calendar => calendar.primary) || googleCalendars[0]).id;
    select.replaceChildren();
    for (const calendar of googleCalendars) {
      const option = document.createElement('option');
      option.value = calendar.id;
      option.textContent = `${calendar.summary || calendar.id}${calendar.primary ? ' (principal)' : ''}`;
      select.appendChild(option);
    }
    select.value = googleCalendarId;
    await chrome.storage.local.set({
      [GOOGLE_CALENDAR_CONNECTED_KEY]: true,
      [GOOGLE_CALENDAR_ID_KEY]: googleCalendarId
    });
    setCalendarConnectionUi(true);
    await loadCalendarEvents();
    showAgendaStatus('Agenda carregada.', 'success');
  } finally {
    select.disabled = false;
  }
}

function selectPanelTab(tabId, persist = true) {
  const tabs = [
    { id: 'customer-tab', panelId: 'customer-panel', title: 'CSM' },
    { id: 'agenda-tab', panelId: 'agenda-panel', title: 'Agenda' },
    { id: 'sdr-tab', panelId: 'sdr-panel', title: 'SDR' }
  ];
  const activeTab = tabs.find(tab => tab.id === tabId) || tabs[0];
  for (const tab of tabs) {
    const button = document.getElementById(tab.id);
    button.setAttribute('aria-selected', String(tab.id === activeTab.id));
    button.tabIndex = tab.id === activeTab.id ? 0 : -1;
    document.getElementById(tab.panelId).hidden = tab.id !== activeTab.id;
  }
  document.getElementById('panel-title').textContent = activeTab.title;
  if (persist) {
    chrome.storage.local.set({ [LAST_PANEL_TAB_KEY]: activeTab.id })
      .catch(error => showStatus(`Não foi possível salvar a última aba: ${error.message}`, 'error'));
  }

  if (activeTab.id === 'agenda-tab' && googleCalendarConnected && !googleCalendarToken) {
    loadGoogleCalendar(false).catch(error => showAgendaStatus(error.message));
  } else if (activeTab.id === 'agenda-tab' && !googleCalendarConnected) {
    showAgendaStatus('Entre com sua conta Google para carregar as agendas disponíveis.', '');
  }
}

const panelTabs = [...document.querySelectorAll('.view-tab')];
for (const tab of panelTabs) {
  tab.addEventListener('click', () => selectPanelTab(tab.id));
  tab.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const currentIndex = panelTabs.indexOf(tab);
    const offset = event.key === 'ArrowRight' ? 1 : -1;
    const nextTab = panelTabs[(currentIndex + offset + panelTabs.length) % panelTabs.length];
    nextTab.focus();
    nextTab.click();
  });
}

document.getElementById('connect-google-calendar').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  showAgendaStatus('');
  try {
    googleCalendarToken = '';
    await loadGoogleCalendar(true);
  } catch (error) {
    showAgendaStatus(error.message);
  } finally {
    button.disabled = false;
  }
});

document.getElementById('google-calendar-select').addEventListener('change', async event => {
  googleCalendarId = event.currentTarget.value;
  try {
    await chrome.storage.local.set({ [GOOGLE_CALENDAR_ID_KEY]: googleCalendarId });
    await loadCalendarEvents();
    showAgendaStatus('Agenda atualizada.', 'success');
  } catch (error) {
    showAgendaStatus(error.message);
  }
});

document.getElementById('refresh-google-calendar').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await loadCalendarEvents();
    showAgendaStatus('Agenda atualizada.', 'success');
  } catch (error) {
    showAgendaStatus(error.message);
  } finally {
    button.disabled = false;
  }
});

document.getElementById('disconnect-google-calendar').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await chrome.identity.clearAllCachedAuthTokens();
    await chrome.storage.local.remove([GOOGLE_CALENDAR_CONNECTED_KEY, GOOGLE_CALENDAR_ID_KEY]);
    googleCalendarToken = '';
    googleCalendarId = '';
    googleCalendars = [];
    setCalendarConnectionUi(false);
    document.getElementById('google-calendar-select').replaceChildren();
    document.getElementById('calendar-events').replaceChildren();
    document.getElementById('calendar-date').hidden = true;
    showAgendaStatus('Conta Google desconectada desta extensão.', 'success');
  } catch (error) {
    showAgendaStatus(error.message);
  } finally {
    button.disabled = false;
  }
});

document.getElementById('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  clearStatus();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const email = String(formData.get('email')).trim();
  const password = String(formData.get('password'));
  const code = String(formData.get('code'));
  setBusy(form, true, 'Conectando…');
  try {
    const permitted = await chrome.permissions.request({
      origins: ['https://apiadm.nextfit.com.br/*', 'https://api.nextfit.com.br/*']
    });
    if (!permitted) throw new Error('A permissão para conectar à Next Fit não foi concedida.');
    await send('login', { email, password, code });
    await chrome.storage.local.set({
      [AGENT_EMAIL_KEY]: email,
      [LOGIN_CREDENTIALS_KEY]: { email, password, code }
    });
    const savedPanel = await chrome.storage.local.get(LAST_PANEL_TAB_KEY);
    selectPanelTab(savedPanel[LAST_PANEL_TAB_KEY], false);
    form.reset();
    loginView.hidden = true;
    workspaceView.hidden = false;
    if (customerPhone) {
      await searchBases(customerPhone, {
        automatic: true,
        statusHandler: activeSearchStatusHandler()
      });
    } else {
      showStatus('Conectado. Selecione uma conversa ou informe o telefone ou e-mail do cliente.');
    }
  } catch (error) {
    showStatus(error.message, 'error');
  } finally {
    setBusy(form, false);
  }
});

document.getElementById('search-form').addEventListener('submit', event => {
  event.preventDefault();
  clearStatus();
  searchBases(searchInput.value).catch(error => showStatus(error.message, 'error'));
});

document.getElementById('sdr-search-form').addEventListener('submit', event => {
  event.preventDefault();
  showSdrSearchStatus('');
  searchBases(sdrSearchInput.value, {
    form: event.currentTarget,
    statusHandler: showSdrSearchStatus
  }).catch(error => showSdrSearchStatus(error.message, 'error'));
});

searchInput.addEventListener('input', () => {
  const query = normalizedSearchValue(searchInput.value);
  if (query !== searchInput.value) searchInput.value = query;
  sdrSearchInput.value = query;
});

sdrSearchInput.addEventListener('input', () => {
  const query = normalizedSearchValue(sdrSearchInput.value);
  if (query !== sdrSearchInput.value) sdrSearchInput.value = query;
  searchInput.value = query;
});

document.getElementById('change-client').addEventListener('click', () => {
  selectionSequence += 1;
  indicatorsRequestSequence += 1;
  nextfitPayRequestSequence += 1;
  resetNextfitPaySummary('Nenhum cadastro selecionado');
  resetObservationForm();
  selectedBase = null;
  loadSdrData();
  document.getElementById('selected-view').hidden = true;
  clearStatus();
});

document.getElementById('reload-indicators').addEventListener('click', () => {
  loadBusinessIndicators();
});

document.getElementById('reload-sdr').addEventListener('click', () => {
  loadSdrData();
});

async function prepareObservation(button, form, typeSelect, observationText, status) {
  const cadastroId = selectedBase?.Id;
  if (!cadastroId) {
    status.className = 'status error';
    status.textContent = 'Selecione um cadastro antes de criar uma observação.';
    status.hidden = false;
    return;
  }
  const requestId = ++observationRequestSequence;
  button.disabled = true;
  button.textContent = 'Carregando…';
  status.className = 'status';
  status.textContent = 'Carregando o tipo de observação…';
  status.hidden = false;
  try {
    const result = await send('observation:form', { cadastroId });
    if (requestId !== observationRequestSequence || Number(selectedBase?.Id) !== Number(cadastroId)) return;
    typeSelect.replaceChildren(...result.types.map(type => new Option(type, type)));
    typeSelect.value = result.types.includes('Contato inicial')
      ? 'Contato inicial'
      : result.types[0];
    observationText.value = OBSERVATION_PRESETS[typeSelect.value];
    typeSelect.disabled = false;
    observationReadyCadastroId = Number(cadastroId);
    form.hidden = false;
    status.hidden = true;
    status.textContent = '';
  } catch (error) {
    if (requestId !== observationRequestSequence) return;
    status.className = 'status error';
    status.textContent = error.message;
    status.hidden = false;
  } finally {
    if (requestId === observationRequestSequence) {
      button.disabled = false;
      button.textContent = 'Criar observação';
    }
  }
}

async function submitObservation(event, form, typeSelect, observationText, status) {
  event.preventDefault();
  const cadastroId = selectedBase?.Id;
  if (!cadastroId || observationReadyCadastroId !== Number(cadastroId)) {
    status.className = 'status error';
    status.textContent = 'Carregue novamente o tipo da observação para o cadastro selecionado.';
    status.hidden = false;
    return;
  }
  const requestId = observationRequestSequence;
  const submitButton = form.querySelector('button[type="submit"]');
  setBusy(form, true, 'Registrando…');
  status.hidden = true;
  try {
    await send('observation:create', {
      cadastroId,
      observation: observationText.value,
      observationType: typeSelect.value
    });
    if (requestId !== observationRequestSequence || Number(selectedBase?.Id) !== Number(cadastroId)) return;
    resetObservationForm();
    status.className = 'status success';
    status.textContent = 'Observação registrada no cadastro da Next Fit.';
    status.hidden = false;
    loadSdrData();
  } catch (error) {
    if (requestId !== observationRequestSequence) return;
    status.className = 'status error';
    status.textContent = error.message;
    status.hidden = false;
  } finally {
    setBusy(form, false);
    submitButton.disabled = false;
  }
}

for (const prefix of ['', 'sdr-']) {
  const form = document.getElementById(`${prefix}observation-form`);
  const typeSelect = document.getElementById(`${prefix}observation-type`);
  const observationText = document.getElementById(`${prefix}observation-text`);
  const status = document.getElementById(`${prefix}observation-status`);
  document.getElementById(`${prefix}prepare-observation`).addEventListener('click', event => {
    prepareObservation(event.currentTarget, form, typeSelect, observationText, status);
  });
  form.addEventListener('submit', event => submitObservation(
    event, form, typeSelect, observationText, status
  ));
  typeSelect.addEventListener('change', event => {
    const preset = OBSERVATION_PRESETS[event.currentTarget.value];
    if (preset !== undefined) observationText.value = preset;
  });
}

async function openSystemAccess(button, notify) {
  if (!selectedBase?.Id) {
    notify('Selecione um cadastro antes de acessar o sistema.', 'error');
    return;
  }
  button.disabled = true;
  try {
    const access = await send('access:link');
    let copyError = null;
    try {
      await navigator.clipboard.writeText(access.url);
    } catch (error) {
      copyError = error;
    }
    try {
      await send('access:open');
    } catch (error) {
      const copiedText = copyError ? '' : ' O link foi copiado para a área de transferência.';
      notify(`${error.message}${copiedText}`, 'error');
      return;
    }
    if (copyError) {
      notify(`A janela anônima foi aberta, mas não foi possível copiar o link. Copie-o manualmente: ${access.url}`, 'error');
    } else {
      notify('Acesso copiado e aberto em uma nova janela anônima.', 'success');
    }
  } catch (error) {
    notify(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

function showSdrAccessStatus(message, kind = '') {
  const status = document.getElementById('sdr-access-status');
  status.className = `status${kind ? ` ${kind}` : ''}`;
  status.textContent = message;
  status.hidden = false;
}

document.getElementById('access-system').addEventListener('click', event => {
  openSystemAccess(event.currentTarget, showStatus);
});
document.getElementById('sdr-access-system').addEventListener('click', event => {
  openSystemAccess(event.currentTarget, showSdrAccessStatus);
});

document.getElementById('reload-invoices').addEventListener('click', async event => {
  const button = event.currentTarget;
  if (!selectedBase?.Id) {
    showStatus('Selecione um cadastro antes de atualizar as faturas.', 'error');
    return;
  }
  const cadastroId = selectedBase.Id;
  button.disabled = true;
  try {
    const invoices = await send('invoice:list', { cadastroId });
    if (Number(selectedBase?.Id) !== Number(cadastroId)) return;
    selectedBase.FaturasRecentes = invoices;
    selectedBase.FaturasErro = '';
    renderCustomerMetrics(selectedBase);
    renderInvoices(invoices);
    showStatus('Faturas atualizadas.', 'success');
  } catch (error) {
    showStatus(error.message, 'error');
  } finally {
    button.disabled = false;
  }
});

document.getElementById('close').addEventListener('click', () => {
  document.querySelector('#login-form [name="password"]').value = '';
  document.querySelector('#login-form [name="code"]').value = '';
  if (window.parent === window) {
    window.close();
    return;
  }
  window.parent.postMessage({ type: 'help-gojo:panel:close' }, WHATSAPP_ORIGIN);
});

document.getElementById('theme-toggle').addEventListener('click', async () => {
  const currentTheme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
  applyTheme(nextTheme);
  try {
    await chrome.storage.local.set({ [THEME_KEY]: nextTheme });
  } catch (error) {
    applyTheme(currentTheme);
    showStatus(`Não foi possível salvar o tema: ${error.message}`, 'error');
  }
});

window.addEventListener('message', event => {
  const isContextUpdate = event.data?.type === 'help-gojo:panel:context';
  if (
    event.source !== window.parent ||
    event.origin !== WHATSAPP_ORIGIN ||
    !isContextUpdate ||
    typeof event.data?.conversationId !== 'string'
  ) {
    return;
  }
  const nextPhone = normalizedPhone(event.data.phone);
  const sameConversation = event.data.conversationId === conversationId;
  if (!nextPhone && sameConversation && customerPhone) return;
  if (nextPhone !== customerPhone || !sameConversation) {
    resetCustomerContext(nextPhone, event.data.conversationId);
  }
});

async function initialize() {
  const params = new URLSearchParams(location.search);
  customerPhone = normalizedPhone(params.get('clientPhone'));
  conversationId = params.get('conversationId') || '';
  searchInput.value = customerPhone;
  sdrSearchInput.value = customerPhone;

  const emailInput = document.querySelector('#login-form [name="email"]');
  const passwordInput = document.querySelector('#login-form [name="password"]');
  const codeInput = document.querySelector('#login-form [name="code"]');
  const saved = await chrome.storage.local.get([
    AGENT_EMAIL_KEY,
    LOGIN_CREDENTIALS_KEY,
    GOOGLE_CALENDAR_CONNECTED_KEY,
    GOOGLE_CALENDAR_ID_KEY,
    LAST_PANEL_TAB_KEY,
    THEME_KEY
  ]);
  await chrome.storage.local.remove('helpGojoGoogleCalendarUrl');
  applyTheme(saved[THEME_KEY]);
  const credentials = saved[LOGIN_CREDENTIALS_KEY];
  if (credentials && typeof credentials === 'object') {
    emailInput.value = typeof credentials.email === 'string'
      ? credentials.email
      : saved[AGENT_EMAIL_KEY] || '';
    passwordInput.value = typeof credentials.password === 'string' ? credentials.password : '';
    codeInput.value = typeof credentials.code === 'string' ? credentials.code : '';
  } else if (saved[AGENT_EMAIL_KEY]) {
    emailInput.value = saved[AGENT_EMAIL_KEY];
  }

  googleCalendarId = typeof saved[GOOGLE_CALENDAR_ID_KEY] === 'string'
    ? saved[GOOGLE_CALENDAR_ID_KEY]
    : '';
  setCalendarConnectionUi(saved[GOOGLE_CALENDAR_CONNECTED_KEY] === true);
  selectPanelTab(saved[LAST_PANEL_TAB_KEY], false);
  if (!googleCalendarConnected) {
    showAgendaStatus('Entre com sua conta Google para carregar as agendas disponíveis.', '');
  }

  try {
    const session = await send('status', { conversationId });
    if (!session?.authenticated) {
      await requireAuthentication();
      return;
    }
    loginView.hidden = true;
    workspaceView.hidden = false;
    if (session.base) {
      selectedBase = session.base;
      updateSelectedBase(selectedBase);
      loadBusinessIndicators();
    }
    if (customerPhone) {
      await searchBases(customerPhone, {
        automatic: true,
        statusHandler: activeSearchStatusHandler()
      });
    } else {
      showStatus('Sessão conectada. Selecione uma conversa ou informe o telefone ou e-mail do cliente.');
    }
  } catch (error) {
    await requireAuthentication(error.message);
  }
}

initialize().catch(error => showStatus(error.message, 'error'));
