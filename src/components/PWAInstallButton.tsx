import { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWA';

export function PWAInstallButton({
  collapsed = false,
  label = 'Install App',
}: {
  collapsed?: boolean;
  label?: string;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title={label}
        className={`w-full h-8 flex items-center gap-2.5 text-[12.5px] font-medium text-[var(--accent-focus)] hover:bg-[var(--bg-hover)] rounded-md cursor-pointer instrument-ease ${
          collapsed ? 'justify-center px-0' : 'px-3'
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        {!collapsed && <span className="truncate">{label}</span>}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title={label}
          className={`w-full h-8 flex items-center gap-2.5 text-[12.5px] font-medium text-[var(--accent-focus)] hover:bg-[var(--bg-hover)] rounded-md cursor-pointer instrument-ease ${
            collapsed ? 'justify-center px-0' : 'px-3'
          }`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          {!collapsed && <span className="truncate">{label}</span>}
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install on iPhone or iPad"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-[15px] font-semibold text-[var(--ink-primary)]">
                Install Bio-Research OS on iOS
              </h3>
              <p className="text-[13px] text-[var(--ink-secondary)] leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari.<br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-2 text-[12.5px] font-medium bg-[var(--ink-primary)] text-[var(--bg-canvas)] rounded-md cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
