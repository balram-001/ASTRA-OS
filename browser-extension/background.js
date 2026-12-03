let pollTimer;

async function pollActions() {
  const { whitelistedTabIds = [] } = await chrome.storage.session.get(['whitelistedTabIds']);
  if (!whitelistedTabIds.length) return;
  try {
    const query = whitelistedTabIds.map((tabId) => `tab_id=${encodeURIComponent(tabId)}`).join('&');
    const payload = await fetch(`http://127.0.0.1:8765/extension/actions?${query}`).then((response) => response.json());
    for (const action of payload.actions || []) {
      if (action.type !== 'fill' || !Array.isArray(action.fields)) continue;
      let applied = 0;
      for (const tabId of whitelistedTabIds) {
        try {
          const result = await chrome.scripting.executeScript({ target: { tabId }, func: fillApprovedFormFields, args: [action.fields] });
          applied = result?.[0]?.result?.applied || 0;
          if (applied > 0) break;
        } catch (_) {}
      }
      await fetch('http://127.0.0.1:8765/extension/action-result', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action_id: action.action_id, ok: applied > 0, field_count: applied }) });
    }
  } catch (_) {}
}

function connectBridge() {
  if (pollTimer) return;
  pollActions();
  pollTimer = setInterval(pollActions, 1200);
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'connect_astra_bridge') connectBridge();
});
chrome.storage.onChanged.addListener((_changes, area) => { if (area === 'session') pollActions(); });

async function fillApprovedFormFields(fields) {
  const allowedTypes = new Set(['text', 'email', 'tel', 'number', 'url', 'search']);
  let applied = 0;
  for (const field of fields) {
    const key = String(field?.key || ''); const value = String(field?.value || ''); const separator = key.indexOf(':');
    if (separator < 1) continue;
    const kind = key.slice(0, separator); const identifier = key.slice(separator + 1);
    const element = kind === 'id' ? document.getElementById(identifier) : kind === 'name' ? document.getElementsByName(identifier)[0] : null;
    if (!element || element.disabled || element.readOnly || element.type === 'hidden') continue;
    const isTextArea = element.tagName === 'TEXTAREA'; const isSelect = element.tagName === 'SELECT';
    if (!isTextArea && !isSelect && !allowedTypes.has(String(element.type || '').toLowerCase())) continue;
    element.focus();
    if (isSelect) {
      element.value = value;
      element.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      element.value = '';
      for (const character of value) {
        element.value += character;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 8));
      }
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }
    applied += 1;
  }
  return { applied };
}
