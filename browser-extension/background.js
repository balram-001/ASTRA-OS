// Astra OS local action bridge. It accepts actions only for tabs the user whitelisted.
let bridge;

function registerTabs() {
  chrome.storage.session.get(['whitelistedTabIds'], ({ whitelistedTabIds = [] }) => {
    if (bridge?.readyState === WebSocket.OPEN) bridge.send(JSON.stringify({ type: 'register', tab_ids: whitelistedTabIds }));
  });
}

function connectBridge() {
  if (bridge && (bridge.readyState === WebSocket.OPEN || bridge.readyState === WebSocket.CONNECTING)) return;
  bridge = new WebSocket('ws://127.0.0.1:8765/extension/actions');
  bridge.onopen = registerTabs;
  bridge.onmessage = async (event) => {
    let action;
    try { action = JSON.parse(event.data); } catch (_) { return; }
    if (action.type !== 'fill_form' || !Array.isArray(action.fields)) return;
    chrome.storage.session.get(['whitelistedTabIds'], async ({ whitelistedTabIds = [] }) => {
      for (const tabId of whitelistedTabIds) {
        try {
          const result = await chrome.scripting.executeScript({ target: { tabId }, func: fillApprovedFormFields, args: [action.fields] });
          const applied = result?.[0]?.result?.applied || 0;
          if (applied > 0) { bridge?.send(JSON.stringify({ type: 'applied', action_id: action.action_id, tab_id: tabId, field_count: applied })); break; }
        } catch (_) { /* Closed/navigated tab: skip safely. */ }
      }
    });
  };
  bridge.onclose = () => { bridge = undefined; setTimeout(connectBridge, 2000); };
  bridge.onerror = () => bridge?.close();
}

// Deliberately do not connect when Chrome starts or when the extension loads.
// The local bridge is activated only after the user presses “Send Connected Tabs to Astra”.
// This avoids background access and avoids noisy connection errors while the backend is offline.
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'connect_astra_bridge') connectBridge();
});
chrome.storage.onChanged.addListener((_changes, area) => { if (area === 'session') registerTabs(); });

// Runs inside the approved tab. Passwords, OTPs, payment, files and hidden fields are excluded.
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
