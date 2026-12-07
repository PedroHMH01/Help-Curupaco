const GOJO_HOST_ID = 'help-gojo-whatsapp-host';
const LAYOUT_STORAGE_KEY = 'helpGojoFloatingLayout';
const GOJO_STYLE = `
  :host { all: initial; }
  .launcher {
    position: fixed; z-index: 2147483646; right: 24px; bottom: 88px;
    width: 60px; height: 60px; border: 0; border-radius: 50%;
    padding: 0; overflow: hidden; background: #fff; box-shadow: 0 4px 16px #21142c55;
    cursor: grab; touch-action: none;
  }
  .launcher:active { cursor: grabbing; }
  .launcher img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .panel {
    position: fixed; z-index: 2147483647; left: 0; top: 0;
    box-sizing: border-box;
    width: min(520px, calc(100vw - 32px)); height: min(760px, calc(100vh - 180px));
    min-width: min(320px, calc(100vw - 16px));
    min-height: min(360px, calc(100vh - 16px)); overflow: hidden; border: 1px solid #e6deed;
    border-radius: 14px; background: #f5f2f8;
    box-shadow: 0 12px 40px #21142c45;
  }
  iframe { width: 100%; height: 100%; border: 0; background: #f5f2f8; }
  .resize-handle { position: absolute; z-index: 2; touch-action: none; }
  .resize-n, .resize-s { left: 12px; right: 12px; height: 8px; cursor: ns-resize; }
  .resize-n { top: 0; }
  .resize-s { bottom: 0; }
  .resize-e, .resize-w { top: 12px; bottom: 12px; width: 8px; cursor: ew-resize; }
  .resize-e { right: 0; }
  .resize-w { left: 0; }
  .resize-ne, .resize-nw, .resize-se, .resize-sw {
    width: 16px; height: 16px;
  }
  .resize-ne, .resize-sw { cursor: nesw-resize; }
  .resize-nw, .resize-se { cursor: nwse-resize; }
  .resize-ne { top: 0; right: 0; }
  .resize-nw { top: 0; left: 0; }
  .resize-se {
    right: 0; bottom: 0;
    background: repeating-linear-gradient(135deg, transparent 0 5px, #806a8c88 5px 7px);
  }
  .resize-sw { bottom: 0; left: 0; }
  @media (max-width: 560px) {
    .launcher { right: 14px; bottom: 76px; }
    .panel { width: calc(100vw - 16px); height: calc(100vh - 154px); }
  }
`;

let host;
let shadow;
let panel;
let frame;
let launcher;
let launcherPositionSet = false;
let panelSizeSet = false;
let layoutReady = false;
let titleDrag = null;
let panelLeftOffset = null;
let lastContextKey = '';
let lastConversationId = '';
let resolvedContextKey = '';
let resolvedContextPhone = '';
let resolvedContextConversationId = '';
let attemptedContextLookupKey = '';
let attemptedDrawerLookupKey = '';
let contextGeneration = 0;
let resolvingContextKey = '';
let cancelContactDrawerWait = null;
let syncScheduled = false;

function getPhoneFromText(value) {
  const candidates = String(value || '').match(/\+?\d[\d\s().-]{8,}\d/g) || [];
  for (const candidate of candidates) {
    let phone = candidate.replace(/\D/g, '');
    if (phone.startsWith('55') && (phone.length === 12 || phone.length === 13)) {
      phone = phone.slice(2);
    }
    if (/^\d{10,11}$/.test(phone)) return phone;
  }
  return '';
}

function getChatHeader() {
  return document.querySelector('#main header') ||
    document.querySelector('[data-testid="conversation-header"]') ||
    null;
}

function normalizedContactText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('pt-BR');
}

function hasPhoneSection(element) {
  const text = normalizedContactText(element?.innerText || element?.textContent);
  return text.includes('recado e numero de telefone') ||
    text.includes('about and phone number');
}

function isVisible(element) {
  if (!element || element.hidden) return false;
  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' &&
    element.getClientRects().length > 0;
}

function findContactInfoDrawer() {
  const knownDrawer = document.querySelector('[data-testid="contact-info-drawer"]');
  if (isVisible(knownDrawer)) return knownDrawer;
  return Array.from(document.querySelectorAll('[role="dialog"], aside, [data-testid*="drawer"]'))
    .find(element => isVisible(element) &&
      (hasPhoneSection(element) || getPhoneFromText(element.innerText || element.textContent))) || null;
}

function findPhoneSection(drawer) {
  return Array.from(drawer.querySelectorAll('*'))
    .filter(element => hasPhoneSection(element))
    .sort((left, right) =>
      (left.innerText || left.textContent || '').length -
      (right.innerText || right.textContent || '').length
    )[0] || drawer;
}

function getPhoneFromContactDrawer(drawer) {
  let section = findPhoneSection(drawer);
  while (section) {
    const phone = getPhoneFromText(section.innerText || section.textContent);
    if (phone) return phone;
    if (section === drawer) break;
    section = section.parentElement;
  }
  return '';
}

function findContactInfoButton() {
  return getChatHeader()?.querySelector(
    'button[data-testid="conversation-info-header-button"]'
  ) || document.querySelector(
    'button[data-testid="conversation-info-header-button"]'
  );
}

function waitForContactInfoDrawer(generation, timeout = 8000) {
  return new Promise(resolve => {
    let finished = false;
    const observer = new MutationObserver(checkForDrawer);
    const timer = setTimeout(() => finish(findContactInfoDrawer()), timeout);
    function finish(drawer) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      observer.disconnect();
      if (cancelContactDrawerWait === cancel) cancelContactDrawerWait = null;
      resolve(drawer);
    }
    function checkForDrawer() {
      if (generation !== contextGeneration) {
        finish(null);
        return;
      }
      const drawer = findContactInfoDrawer();
      if (drawer && getPhoneFromContactDrawer(drawer)) finish(drawer);
    }
    const cancel = () => finish(null);
    cancelContactDrawerWait = cancel;
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true
    });
    checkForDrawer();
  });
}

async function resolveConversationPhone(context, key, generation) {
  if (context.phone) {
    resolvedContextKey = key;
    resolvedContextConversationId = context.conversationId;
    return;
  }
  if (resolvedContextKey === key) return;
  let drawer = findContactInfoDrawer();
  if (!drawer) {
    const infoButton = findContactInfoButton();
    attemptedContextLookupKey = key;
    if (!infoButton) return;
    infoButton.click();
    drawer = await waitForContactInfoDrawer(generation);
    if (generation !== contextGeneration) return;
    if (!drawer) drawer = findContactInfoDrawer();
    if (drawer) {
      attemptedDrawerLookupKey = key;
    }
  } else {
    attemptedDrawerLookupKey = key;
  }

  if (!drawer) return;

  const phone = getPhoneFromContactDrawer(drawer);
  if (!phone || generation !== contextGeneration) return;
  resolvedContextKey = key;
  resolvedContextPhone = phone;
  resolvedContextConversationId = context.conversationId;
  setFrameContext({ phone, conversationId: context.conversationId });
}

function beginContactPhoneLookup(context, key, generation) {
  resolvingContextKey = key;
  resolveConversationPhone(context, key, generation)
    .catch(error => {
      if (generation === contextGeneration) {
        console.warn('Help Gojo não conseguiu ler o telefone do contato.', error);
      }
    })
    .finally(() => {
      if (resolvingContextKey === key) resolvingContextKey = '';
    });
}

function currentConversationContext() {
  const header = getChatHeader();
  const headerText = header?.innerText?.trim() || '';
  const phone = getPhoneFromText(headerText);
  const title = header?.querySelector(
    '[title]:not(button[data-testid="conversation-info-header-button"])'
  )?.getAttribute('title') || '';
  const contactLabel = headerText.split('\n').map(line => line.trim()).find(Boolean) || title;
  const chatId = header?.querySelector('[data-id]')?.getAttribute('data-id') ||
    header?.getAttribute('data-id') || '';
  const contextValue = [chatId, normalizedContactText(contactLabel), phone].filter(Boolean).join(':');
  if (!contextValue) return { phone: '', conversationId: '' };
  const safeId = contextValue.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 100);
  return { phone, conversationId: `wa-${safeId}` };
}

function extensionUrl() {
  return chrome.runtime.getURL('gojo-dashboard.html');
}

function syncConversationContext() {
  if (!frame?.contentWindow) return;
  const context = currentConversationContext();
  if (!context.conversationId) return;
  setFrameContext(context);
}

function setFrameContext(context) {
  if (!frame?.contentWindow || !context.conversationId) return;
  const phone = context.phone ||
    (context.conversationId === resolvedContextConversationId ? resolvedContextPhone : '');
  frame.contentWindow.postMessage({
    type: 'help-gojo:panel:context',
    phone,
    conversationId: context.conversationId
  }, new URL(extensionUrl()).origin);
}

function openPanel() {
  syncConversationContext();
  const context = currentConversationContext();
  const phone = context.phone ||
    (context.conversationId === resolvedContextConversationId ? resolvedContextPhone : '');
  if (!frame.src) {
    const url = new URL(extensionUrl());
    if (phone) url.searchParams.set('clientPhone', phone);
    if (context.conversationId) url.searchParams.set('conversationId', context.conversationId);
    frame.src = url.toString();
  } else {
    setFrameContext({ ...context, phone });
  }
  panel.hidden = false;
  positionPanelNearLauncher();
  shadow.querySelector('.launcher').setAttribute('aria-expanded', 'true');
}

function closePanel() {
  panel.hidden = true;
  shadow.querySelector('.launcher').setAttribute('aria-expanded', 'false');
}

function bounded(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

function setLauncherPosition(left, top) {
  const maxLeft = window.innerWidth - launcher.offsetWidth;
  const maxTop = window.innerHeight - launcher.offsetHeight;
  launcher.style.left = `${bounded(left, 0, maxLeft)}px`;
  launcher.style.top = `${bounded(top, 0, maxTop)}px`;
  launcher.style.right = 'auto';
  launcher.style.bottom = 'auto';
  launcherPositionSet = true;
  positionPanelNearLauncher();
}

function setPanelSize(width, height) {
  const inlineLeft = parseFloat(panel.style.left);
  const panelLeft = Number.isFinite(inlineLeft) ? inlineLeft : 8;
  const maxWidth = Math.max(0, window.innerWidth - Math.max(8, panelLeft) - 8);
  const maxHeight = window.innerHeight - 16;
  const minWidth = Math.min(320, maxWidth);
  const minHeight = Math.min(360, maxHeight);
  panel.style.minWidth = `${minWidth}px`;
  panel.style.minHeight = `${minHeight}px`;
  panel.style.width = `${bounded(width, minWidth, maxWidth)}px`;
  panel.style.height = `${bounded(height, minHeight, maxHeight)}px`;
  panelSizeSet = true;
  positionPanelNearLauncher();
}

function positionPanelNearLauncher() {
  if (!launcher || !panel) return;
  const launcherRect = launcher.getBoundingClientRect();
  const panelStyle = window.getComputedStyle(panel);
  const panelWidth = panel.getBoundingClientRect().width || parseFloat(panelStyle.width);
  const panelHeight = panel.getBoundingClientRect().height || parseFloat(panelStyle.height);
  const gap = 10;
  const spaceAbove = launcherRect.top - gap - 8;
  const spaceBelow = window.innerHeight - launcherRect.bottom - gap - 8;
  let top;

  if (panelHeight <= spaceAbove) {
    top = launcherRect.top - panelHeight - gap;
  } else if (panelHeight <= spaceBelow) {
    top = launcherRect.bottom + gap;
  } else {
    top = bounded(launcherRect.top - panelHeight - gap, 8, window.innerHeight - panelHeight - 8);
  }

  const preferredLeft = Number.isFinite(panelLeftOffset)
    ? launcherRect.left + panelLeftOffset
    : launcherRect.right - panelWidth;
  const left = bounded(preferredLeft, 8, window.innerWidth - panelWidth - 8);
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.style.right = 'auto';
  panel.style.bottom = 'auto';
}

async function restoreLayout() {
  try {
    const stored = await chrome.storage.local.get(LAYOUT_STORAGE_KEY);
    const layout = stored[LAYOUT_STORAGE_KEY];
    if (layout && Number.isFinite(layout.panelLeftOffset)) {
      panelLeftOffset = layout.panelLeftOffset;
    }
    if (layout && Number.isFinite(layout.launcherLeft) && Number.isFinite(layout.launcherTop)) {
      setLauncherPosition(layout.launcherLeft, layout.launcherTop);
    }
    if (
      layout &&
      Number.isFinite(layout.panelWidth) && layout.panelWidth > 0 &&
      Number.isFinite(layout.panelHeight) && layout.panelHeight > 0
    ) {
      setPanelSize(layout.panelWidth, layout.panelHeight);
    }
  } catch (error) {
    console.warn('Help Gojo não conseguiu restaurar o layout salvo.', error);
  } finally {
    layoutReady = true;
    positionPanelNearLauncher();
  }
}

async function saveLayout() {
  const layout = {};
  if (launcherPositionSet) {
    const rect = launcher.getBoundingClientRect();
    layout.launcherLeft = rect.left;
    layout.launcherTop = rect.top;
  }
  if (panelSizeSet) {
    const rect = panel.getBoundingClientRect();
    layout.panelWidth = rect.width;
    layout.panelHeight = rect.height;
  }
  if (Number.isFinite(panelLeftOffset)) {
    layout.panelLeftOffset = panelLeftOffset;
  }
  try {
    await chrome.storage.local.set({ [LAYOUT_STORAGE_KEY]: layout });
  } catch (error) {
    console.warn('Help Gojo não conseguiu salvar o layout.', error);
  }
}

function enableLauncherDragging() {
  let pointerStart;
  let launcherStart;
  let moved = false;
  let suppressNextClick = false;

  launcher.addEventListener('pointerdown', event => {
    if (!layoutReady || event.button !== 0) return;
    pointerStart = { x: event.clientX, y: event.clientY };
    const rect = launcher.getBoundingClientRect();
    launcherStart = { x: rect.left, y: rect.top };
    moved = false;
    launcher.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  launcher.addEventListener('pointermove', event => {
    if (!pointerStart) return;
    const deltaX = event.clientX - pointerStart.x;
    const deltaY = event.clientY - pointerStart.y;
    if (!moved && Math.hypot(deltaX, deltaY) < 4) return;
    moved = true;
    setLauncherPosition(launcherStart.x + deltaX, launcherStart.y + deltaY);
  });
  const finishDragging = event => {
    if (moved) {
      suppressNextClick = event.type === 'pointerup';
      saveLayout();
    }
    pointerStart = null;
  };
  launcher.addEventListener('pointerup', finishDragging);
  launcher.addEventListener('pointercancel', finishDragging);
  launcher.addEventListener('click', event => {
    if (suppressNextClick) {
      suppressNextClick = false;
      event.preventDefault();
      return;
    }
    panel.hidden ? openPanel() : closePanel();
  });
}

function enablePanelResizing(handles) {
  for (const handle of handles) {
    let pointerStart;
    let sizeStart;
    const edge = handle.dataset.edge;

    handle.addEventListener('pointerdown', event => {
      if (!layoutReady || event.button !== 0) return;
      const rect = panel.getBoundingClientRect();
      pointerStart = { x: event.clientX, y: event.clientY };
      sizeStart = {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height
      };
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    handle.addEventListener('pointermove', event => {
      if (!pointerStart) return;
      const deltaX = event.clientX - pointerStart.x;
      const deltaY = event.clientY - pointerStart.y;
      const minWidth = Math.min(320, Math.max(0, window.innerWidth - 16));
      const minHeight = Math.min(360, Math.max(0, window.innerHeight - 16));
      const viewportMaxWidth = Math.max(0, window.innerWidth - 16);
      const viewportMaxHeight = Math.max(0, window.innerHeight - 16);
      let { left, top, width, height } = sizeStart;

      if (edge.includes('w')) {
        const maxWidth = Math.min(viewportMaxWidth, sizeStart.right - 8);
        width = bounded(sizeStart.width - deltaX, minWidth, maxWidth);
        left = sizeStart.right - width;
      } else if (edge.includes('e')) {
        const maxWidth = Math.min(viewportMaxWidth, window.innerWidth - 8 - sizeStart.left);
        width = bounded(sizeStart.width + deltaX, minWidth, maxWidth);
      }

      if (edge.includes('n')) {
        const maxHeight = Math.min(viewportMaxHeight, sizeStart.bottom - 8);
        height = bounded(sizeStart.height - deltaY, minHeight, maxHeight);
        top = sizeStart.bottom - height;
      } else if (edge.includes('s')) {
        const maxHeight = Math.min(viewportMaxHeight, window.innerHeight - 8 - sizeStart.top);
        height = bounded(sizeStart.height + deltaY, minHeight, maxHeight);
      }

      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.width = `${width}px`;
      panel.style.height = `${height}px`;
      panelSizeSet = true;
    });
    const finishResizing = () => {
      if (!pointerStart) return;
      pointerStart = null;
      const rect = panel.getBoundingClientRect();
      const launcherRect = launcher.getBoundingClientRect();
      panelLeftOffset = rect.left - launcherRect.left;
      saveLayout();
    };
    handle.addEventListener('pointerup', finishResizing);
    handle.addEventListener('pointercancel', finishResizing);
  }
}

function keepLayoutInViewport() {
  if (launcherPositionSet) {
    const rect = launcher.getBoundingClientRect();
    setLauncherPosition(rect.left, rect.top);
  }
  if (panelSizeSet) {
    const rect = panel.getBoundingClientRect();
    setPanelSize(
      parseFloat(panel.style.width) || rect.width,
      parseFloat(panel.style.height) || rect.height
    );
    saveLayout();
  }
  positionPanelNearLauncher();
}

function ensurePanel() {
  if (host?.isConnected) return;
  host = document.createElement('div');
  host.id = GOJO_HOST_ID;
  shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = GOJO_STYLE;
  launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.className = 'launcher';
  const launcherIcon = document.createElement('img');
  launcherIcon.src = chrome.runtime.getURL('icon.png');
  launcherIcon.alt = '';
  launcher.appendChild(launcherIcon);
  launcher.title = 'Abrir Help Gojo';
  launcher.setAttribute('aria-label', 'Abrir Help Gojo');
  launcher.setAttribute('aria-expanded', 'false');
  panel = document.createElement('section');
  panel.className = 'panel';
  panel.hidden = true;
  const label = document.createElement('span');
  label.hidden = true;
  label.textContent = 'Help Gojo';
  const resizeHandles = [
    ['n', 'pelo topo'],
    ['ne', 'pelo canto superior direito'],
    ['e', 'pela borda direita'],
    ['se', 'pelo canto inferior direito'],
    ['s', 'pela borda inferior'],
    ['sw', 'pelo canto inferior esquerdo'],
    ['w', 'pela borda esquerda'],
    ['nw', 'pelo canto superior esquerdo']
  ].map(([edge, labelText]) => {
    const handle = document.createElement('div');
    handle.className = `resize-handle resize-${edge}`;
    handle.dataset.edge = edge;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-label', `Redimensionar painel ${labelText}`);
    return handle;
  });
  frame = document.createElement('iframe');
  frame.title = 'Help Gojo — dados do cliente';
  frame.addEventListener('load', () => {
    const context = currentConversationContext();
    setFrameContext({
      ...context,
      phone: context.phone ||
        (context.conversationId === resolvedContextConversationId ? resolvedContextPhone : '')
    });
  });
  panel.append(label, frame, ...resizeHandles);
  enableLauncherDragging();
  enablePanelResizing(resizeHandles);
  shadow.append(style, launcher, panel);
  document.documentElement.appendChild(host);
  restoreLayout();
}

function scheduleContextSync() {
  if (syncScheduled) return;
  syncScheduled = true;
  requestAnimationFrame(() => {
    syncScheduled = false;
    if (!host?.isConnected) ensurePanel();
    const context = currentConversationContext();
    if (!context.conversationId) return;
    const conversationChanged = context.conversationId !== lastConversationId;
    if (conversationChanged) {
      lastConversationId = context.conversationId;
      lastContextKey = '';
      resolvedContextPhone = '';
      resolvedContextConversationId = '';
      resolvedContextKey = '';
      attemptedContextLookupKey = '';
      attemptedDrawerLookupKey = '';
      resolvingContextKey = '';
      if (cancelContactDrawerWait) cancelContactDrawerWait();
      contextGeneration += 1;
    }
    const contactDrawer = findContactInfoDrawer();
    if (!contactDrawer && !resolvingContextKey) {
      attemptedDrawerLookupKey = '';
    }
    if (!context.phone && contactDrawer) {
      const drawerPhone = getPhoneFromContactDrawer(contactDrawer);
      if (drawerPhone) {
        resolvedContextPhone = drawerPhone;
        resolvedContextConversationId = context.conversationId;
        resolvedContextKey = `${context.conversationId}:${drawerPhone}`;
      }
    }
    const currentPhone = context.phone ||
      (context.conversationId === resolvedContextConversationId ? resolvedContextPhone : '');
    const key = `${context.conversationId}:${currentPhone}`;
    if (key === lastContextKey) {
      const shouldRetry = contactDrawer
        ? attemptedDrawerLookupKey !== key
        : attemptedContextLookupKey !== key;
      if (resolvedContextKey !== key && resolvingContextKey !== key && shouldRetry) {
        beginContactPhoneLookup(context, key, contextGeneration);
      }
      return;
    }
    lastContextKey = key;
    resolvedContextKey = currentPhone ? key : '';
    resolvedContextPhone = currentPhone;
    resolvedContextConversationId = currentPhone ? context.conversationId : '';
    attemptedContextLookupKey = currentPhone ? key : '';
    attemptedDrawerLookupKey = '';
    if (!conversationChanged) contextGeneration += 1;
    const generation = contextGeneration;
    if (!conversationChanged) {
      if (cancelContactDrawerWait) cancelContactDrawerWait();
    }
    setFrameContext({ ...context, phone: currentPhone });
    if (!currentPhone) beginContactPhoneLookup(context, key, generation);
  });
}

window.addEventListener('message', event => {
  if (
    event.source !== frame?.contentWindow ||
    event.origin !== new URL(extensionUrl()).origin ||
    !event.data ||
    typeof event.data !== 'object'
  ) return;

  if (event.data?.type === 'help-gojo:panel:close') {
    closePanel();
    return;
  }
  if (event.data?.type !== 'help-gojo:panel:drag') return;

  const { phase, screenX, screenY } = event.data;
  if (!Number.isFinite(screenX) || !Number.isFinite(screenY)) return;
  if (phase === 'start') {
    if (
      !Number.isFinite(event.data.startScreenX) ||
      !Number.isFinite(event.data.startScreenY)
    ) return;
    const rect = launcher.getBoundingClientRect();
    titleDrag = {
      screenX: event.data.startScreenX,
      screenY: event.data.startScreenY,
      left: rect.left,
      top: rect.top
    };
  }
  if (!titleDrag || !['start', 'move', 'end'].includes(phase)) return;

  setLauncherPosition(
    titleDrag.left + screenX - titleDrag.screenX,
    titleDrag.top + screenY - titleDrag.screenY
  );
  if (phase === 'end') {
    titleDrag = null;
    saveLayout();
  }
});

const observer = new MutationObserver(scheduleContextSync);
observer.observe(document.documentElement, {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['title', 'aria-label', 'data-id']
});
window.addEventListener('popstate', scheduleContextSync);
window.addEventListener('hashchange', scheduleContextSync);
window.addEventListener('resize', keepLayoutInViewport);
ensurePanel();
scheduleContextSync();
