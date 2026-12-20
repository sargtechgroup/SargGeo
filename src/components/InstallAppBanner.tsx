import { useEffect, useState } from 'react';
import { Smartphone, Download, X, Share } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'my_geocenter_pwa_dismiss_v1';

export function InstallAppBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isIos, setIsIos] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (localStorage.getItem(DISMISS_KEY) === '1') setDismissed(true);
    } catch {
      // ignore
    }

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      Boolean((window.navigator as any).standalone);
    setIsStandalone(standalone);

    const ua = window.navigator.userAgent.toLowerCase();
    const iosDevice = /iphone|ipad|ipod/.test(ua);
    setIsIos(iosDevice);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  if (isStandalone || dismissed) return null;
  if (!deferredPrompt && !isIos) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore
    }
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredPrompt(null);
      setDismissed(true);
    }
  };

  return (
    <div className="bg-gradient-to-r from-slate-900 to-sky-900 text-white px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2 border-b border-sky-800/60">
      <div className="flex items-center gap-2">
        <Smartphone className="w-4 h-4 text-sky-300 shrink-0" />
        {deferredPrompt ? (
          <span>
            Install <strong>My GeoCenter</strong> on your phone for fullscreen maps &amp; live account sync.
          </span>
        ) : (
          <span className="flex items-center gap-1 flex-wrap">
            Install on <strong>iPhone</strong>: tap <Share className="w-3.5 h-3.5 inline text-sky-300" /> <strong>Share</strong> → <strong>Add to Home Screen</strong>.
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        {deferredPrompt && (
          <button
            type="button"
            onClick={handleInstallClick}
            className="px-3 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-white font-semibold flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            Install App
          </button>
        )}
        <button
          type="button"
          onClick={handleDismiss}
          className="p-1 text-slate-300 hover:text-white"
          title="Dismiss"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
