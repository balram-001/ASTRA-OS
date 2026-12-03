import Link from 'next/link';

export default function Home() {
  return (
    <div className="min-h-screen bg-[#090d16] text-white selection:bg-emerald-500 selection:text-black">
      {/* Navigation */}
      <nav className="max-w-6xl mx-auto px-6 py-6 flex justify-between items-center border-b border-gray-800">
        <div className="flex items-center gap-3 font-extrabold text-xl tracking-wider">
          <span className="w-3 h-3 bg-emerald-500 rounded-full shadow-[0_0_12px_#22c55e]"></span>
          <span>ASTRA OS</span>
        </div>
        <div className="text-xs bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-3 py-1 rounded-full font-semibold">
          v0.1.0 MVP • &lt;20MB Footprint
        </div>
      </nav>

      {/* Hero Section */}
      <main className="max-w-6xl mx-auto px-6 pt-20 pb-16 text-center">
        <div className="inline-block bg-[#111827] border border-gray-800 text-sky-400 text-xs font-semibold px-4 py-1.5 rounded-full mb-6">
          Zero-Trust Live Desktop Automation
        </div>
        
        <h1 className="text-4xl md:text-6xl font-extrabold tracking-tight max-w-4xl mx-auto mb-6 bg-gradient-to-r from-white via-gray-200 to-gray-400 bg-clip-text text-transparent leading-tight">
          Eliminate the Toggle Tax Across Screens.
        </h1>
        
       <p className="text-gray-400 text-lg max-w-2xl mx-auto mb-10 leading-relaxed">
  Bridge your browser and local apps with inline commands like <code className="text-emerald-400 bg-gray-900 px-2 py-0.5 rounded">/fix</code> and <code className="text-emerald-400 bg-gray-900 px-2 py-0.5 rounded">/fill</code>. 
  Volatile RAM processing, single-tab isolation, and 0 bytes written to disk.
</p>

        {/* CTA Buttons */}
        <div className="flex justify-center gap-4 flex-wrap mb-6">
          <a 
            href="YOUR_DIRECT_EXE_DOWNLOAD_LINK_HERE" 
            className="bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-bold px-8 py-4 rounded-xl transition-all shadow-[0_4px_20px_rgba(34,197,94,0.3)] hover:-translate-y-0.5 flex items-center gap-2"
          >
            ⬇ Download for Windows (.exe)
          </a>
          <a 
            href="/browser-extension.zip" 
            className="bg-[#111827] hover:border-sky-400 text-white border border-gray-800 font-bold px-8 py-4 rounded-xl transition-all hover:-translate-y-0.5 flex items-center gap-2"
            download
          >
            🧩 Download Chrome Extension (.zip)
          </a>
        </div>
        <p className="text-xs text-gray-500">Windows 10/11 (64-bit) • Installer Size: ~18 MB • No Heavy Local Models</p>

        {/* Feature Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-24 text-left">
          <div className="bg-[#111827] border border-gray-800 p-8 rounded-2xl">
            <div className="text-2xl mb-4">⚡</div>
            <h3 className="text-lg font-bold mb-2 text-white">Cross-Screen Execution</h3>
            <p className="text-sm text-gray-400">Spot an API error in Chrome on Screen 1, type <code className="text-emerald-400">/fix</code>, and watch Astra OS write corrected code straight into VS Code.</p>
          </div>

          <div className="bg-[#111827] border border-gray-800 p-8 rounded-2xl">
            <div className="text-2xl mb-4">🔒</div>
            <h3 className="text-lg font-bold mb-2 text-white">0-Byte Disk Persistence</h3>
            <p className="text-sm text-gray-400">Frames are captured strictly in volatile RAM, locally scrubbed for sensitive keys or passwords, and wiped immediately.</p>
          </div>

          <div className="bg-[#111827] border border-gray-800 p-8 rounded-2xl">
            <div className="text-2xl mb-4">🛡️</div>
            <h3 className="text-lg font-bold mb-2 text-white">Whitelisted Tab Isolation</h3>
            <p className="text-sm text-gray-400">Passive and blind by default. Only the specific browser tabs and desktop windows you explicitly check are visible.</p>
          </div>
        </div>

        {/* Quick Setup */}
        <div className="bg-[#111827] border border-gray-800 rounded-2xl p-8 mt-16 text-left">
          <h2 className="text-2xl font-bold mb-6">Quick Start Guide (Under 60 Seconds)</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <div className="text-emerald-500 font-extrabold text-xs mb-2 tracking-wider">STEP 01</div>
              <h4 className="font-semibold mb-1">Install Astra OS</h4>
              <p className="text-sm text-gray-400">Run the lightweight Tauri Windows installer to launch the floating widget.</p>
            </div>
            <div>
              <div className="text-emerald-500 font-extrabold text-xs mb-2 tracking-wider">STEP 02</div>
              <h4 className="font-semibold mb-1">Load Tab Bridge</h4>
              <p className="text-sm text-gray-400">Unzip the extension and load it via <code className="text-gray-300">chrome://extensions</code>.</p>
            </div>
            <div>
              <div className="text-emerald-500 font-extrabold text-xs mb-2 tracking-wider">STEP 03</div>
              <h4 className="font-semibold mb-1">Configure & Execute</h4>
              <p className="text-sm text-gray-400">Paste your own Gemini/OpenAI API key (BYOK) inside Astra settings—stays 100% on your machine. Whitelist tabs and type <code className="text-emerald-400">/fix</code>.</p>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="text-center py-8 border-t border-gray-800 text-gray-500 text-sm mt-20">
        Built by Balram Patidar • Astra OS Stealth MVP
      </footer>
    </div>
  );
}