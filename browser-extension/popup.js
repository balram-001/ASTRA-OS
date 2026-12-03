document.addEventListener('DOMContentLoaded', async () => {
    const tabListEl = document.getElementById('tabList');
    const saveWhitelistBtn = document.getElementById('saveWhitelistBtn');
    const sendBtn = document.getElementById('sendBtn');
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');
    const notice = document.getElementById('notice');

    function showNotice(message, type = '') {
        notice.textContent = message;
        notice.className = `notice ${type}`;
    }

    // Fetch every normal Chrome window in this *same Chrome profile*.
    // Chrome intentionally prevents one profile's extension from reading another profile.
    const tabs = (await chrome.tabs.query({})).filter((tab) => !tab.incognito);

    // Load previously whitelisted tabs from volatile session storage
    chrome.storage.session.get(['whitelistedTabIds', 'lastContextSent'], (data) => {
        const whitelistedIds = data.whitelistedTabIds || [];
        renderTabCheckboxes(tabs, whitelistedIds);
        const lastSent = data.lastContextSent;
        if (lastSent?.count) {
            statusDot.classList.add('connected');
            statusText.textContent = `✓ Context sent successfully · ${lastSent.count} tab${lastSent.count === 1 ? '' : 's'}`;
            showNotice('Last approved context was sent to Astra successfully. You can send an updated snapshot anytime.', 'success');
        }
    });

    function renderTabCheckboxes(allTabs, selectedIds) {
        tabListEl.innerHTML = '';
        allTabs.sort((a, b) => a.windowId - b.windowId || a.index - b.index).forEach(tab => {
            const div = document.createElement('div');
            div.className = 'tab-item';

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.id = `tab-${tab.id}`;
            checkbox.value = tab.id;
            checkbox.checked = selectedIds.includes(tab.id);

            const label = document.createElement('label');
            label.htmlFor = `tab-${tab.id}`;
            label.textContent = `[Window ${tab.windowId}] ${tab.title || "Untitled Tab"}`;
            label.title = tab.title;

            div.appendChild(checkbox);
            div.appendChild(label);
            tabListEl.appendChild(div);
        });
        updateStatus(selectedIds.length);
    }

    // Save whitelisted tabs to volatile session storage (0 bytes on disk)
    saveWhitelistBtn.addEventListener('click', () => {
        const checkboxes = tabListEl.querySelectorAll('input[type="checkbox"]');
        const selectedIds = [];
        checkboxes.forEach(cb => {
            if (cb.checked) selectedIds.push(parseInt(cb.value));
        });

        if (selectedIds.length < 1) {
            showNotice('Select at least one tab first.', 'error');
            return;
        }
        if (selectedIds.length > 5) {
            showNotice('Maximum 5 tabs are allowed for strict isolation.', 'error');
            return;
        }

        chrome.storage.session.set({ whitelistedTabIds: selectedIds }, () => {
            updateStatus(selectedIds.length);
            showNotice(`${selectedIds.length} tab${selectedIds.length === 1 ? '' : 's'} whitelisted. Send when ready.`, 'success');
        });
    });

    // Send whitelisted tab contexts as a JSON array to backend
    sendBtn.addEventListener('click', async () => {
        sendBtn.disabled = true;
        sendBtn.classList.add('sending');
        showNotice('Sending approved tab context…');
        chrome.storage.session.get(['whitelistedTabIds'], async (data) => {
            const whitelistedIds = data.whitelistedTabIds || [];
            if (whitelistedIds.length === 0) {
                showNotice('No tabs are whitelisted yet.', 'error');
                updateStatus(0);
                sendBtn.classList.remove('sending');
                return;
            }

            const allTabContexts = [];

            for (const tabId of whitelistedIds) {
                try {
                    const results = await chrome.scripting.executeScript({
                        target: { tabId: tabId },
                        func: extractTabContentAndScrub,
                        args: [tabId]
                    });
                    if (results && results[0] && results[0].result) {
                        allTabContexts.push(results[0].result);
                    }
                } catch (err) {
                    console.warn(`Could not extract from tab ${tabId}:`, err);
                }
            }

            if (allTabContexts.length > 0) {
                try {
                    const response = await fetch('http://127.0.0.1:8765/extension/context', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ tabs: allTabContexts })
                    });
                    const resJson = await response.json();
                    if (!response.ok) throw new Error(resJson.detail || 'Backend rejected the context.');
                    const sentCount = resJson.processed_tabs;
                    chrome.storage.session.set({
                        lastContextSent: { count: sentCount, sentAt: Date.now() }
                    });
                    // User has explicitly approved and sent these tabs; now enable the local
                    // action bridge for this session. No bridge connection occurs before this.
                    chrome.runtime.sendMessage({ type: 'connect_astra_bridge' });
                    statusDot.classList.add('connected');
                    statusText.textContent = `✓ Context sent successfully · ${sentCount} tab${sentCount === 1 ? '' : 's'}`;
                    showNotice(`${sentCount} approved tab${sentCount === 1 ? '' : 's'} sent. Closing…`, 'success');
                    window.setTimeout(() => window.close(), 550);
                } catch (e) {
                    console.error("Backend connection failed:", e);
                    showNotice('Could not reach the local Astra backend. Keep this popup open and try again.', 'error');
                    updateStatus(whitelistedIds.length);
                    sendBtn.classList.remove('sending');
                }
            } else {
                showNotice('No readable approved tabs were available. Reopen the extension and try again.', 'error');
                updateStatus(whitelistedIds.length);
                sendBtn.classList.remove('sending');
            }
        });
    });

    function updateStatus(count) {
        if (count > 0) {
            statusDot.classList.add('connected');
            statusText.textContent = `Connected Tabs: ${count}`;
            sendBtn.disabled = false;
        } else {
            statusDot.classList.remove('connected');
            statusText.textContent = "Connected Tabs: 0";
            sendBtn.disabled = true;
        }
    }
});

// Injected helper: reads visible text only; it never edits the page or reads form values.
function extractTabContentAndScrub(tabId) {
    const scrub = (value) => String(value)
        .replace(/sk-[a-zA-Z0-9]{20,}/g, '[REDACTED_API_KEY]')
        .replace(/bearer\s+[a-zA-Z0-9_.-]+/gi, 'Bearer [REDACTED_TOKEN]')
        .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')
        .replace(/\b(password|passwd|pwd)\s*[:=]\s*\S+/gi, '$1=[REDACTED_PASSWORD]');
    return {
        tabId,
        url: window.location.href,
        title: scrub(document.title).substring(0, 300),
        text: scrub(document.body.innerText).substring(0, 1500),
        fields: [...document.querySelectorAll('input, textarea, select')]
            .map((element) => {
                const type = element.tagName === 'TEXTAREA' ? 'textarea' : element.tagName === 'SELECT' ? 'select' : String(element.type || 'text').toLowerCase();
                if (!['text', 'email', 'tel', 'number', 'url', 'search', 'textarea', 'select'].includes(type)) return null;
                const key = element.id ? `id:${element.id}` : element.name ? `name:${element.name}` : '';
                if (!key || element.disabled || element.readOnly) return null;
                const label = element.labels?.[0]?.innerText || element.getAttribute('aria-label') || element.name || element.id;
                return { key, type, label: scrub(label).substring(0, 180), placeholder: scrub(element.placeholder || '').substring(0, 180) };
            })
            .filter(Boolean)
    };
}
