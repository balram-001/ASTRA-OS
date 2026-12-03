# Astra OS Browser Bridge

1. Open `chrome://extensions` in Chrome or Edge.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select this `browser-extension` folder.
4. Open the tabs you want Astra to use in any Chrome window of this profile, click the Astra extension, select **1–5** tabs, then choose **Save Whitelist** and **Send Connected Tabs to Astra**. Chrome isolates profiles by design, so install the extension separately in each Chrome profile you want to connect.

The extension sends only user-whitelisted tab title, URL, and a short visible-text snapshot to the local Astra backend at `127.0.0.1:8765`. Password/API-token patterns are redacted in the extension and scrubbed again by the backend. Context is held in RAM only and cleared after an Astra request. It does not automatically read unselected tabs.
