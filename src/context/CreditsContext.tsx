import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import {
  GUEST_MAX_CREDITS,
  type CreditAccountState,
} from '../engine/credits.ts';

interface CreditsContextValue {
  account: CreditAccountState;
  loading: boolean;
  pricingOpen: boolean;
  blockedReason: string | null;
  openPricing: (reason?: string) => void;
  closePricing: () => void;
  spendCredits: (cost: number, action: string) => Promise<boolean>;
  refreshCredits: () => Promise<void>;
}

const DEFAULT_ACCOUNT: CreditAccountState = {
  planId: 'guest',
  planName: 'Guest (Unregistered)',
  isGuest: true,
  balance: GUEST_MAX_CREDITS,
  maxCredits: GUEST_MAX_CREDITS,
  usedTotal: 0,
  history: [],
};

const STORAGE_KEY = 'my_geocenter_guest_credits_v1';

const CreditsContext = createContext<CreditsContextValue | null>(null);

export function CreditsProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<CreditAccountState>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CreditAccountState;
        // Enforce hard 4-credit guest cap even if localStorage was tampered with
        if (parsed.isGuest) {
          parsed.balance = Math.min(GUEST_MAX_CREDITS, Math.max(0, parsed.balance));
          parsed.maxCredits = GUEST_MAX_CREDITS;
        }
        return parsed;
      }
    } catch {
      // ignore
    }
    return DEFAULT_ACCOUNT;
  });

  const [loading, setLoading] = useState(true);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);

  const persistLocal = (next: CreditAccountState) => {
    setAccount(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const refreshCredits = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/credits');
      if (res.ok) {
        const serverAcct = (await res.json()) as CreditAccountState;
        // Trust server for signed-in accounts; clamp guest to hard 4-credit cap
        setAccount((prev) => {
          const merged: CreditAccountState = serverAcct.isGuest
            ? {
                ...serverAcct,
                balance: Math.min(GUEST_MAX_CREDITS, serverAcct.balance, prev.isGuest ? prev.balance : GUEST_MAX_CREDITS),
              }
            : serverAcct;
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
          } catch {
            // ignore
          }
          return merged;
        });
      }
    } catch {
      // fallback to localStorage state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCredits();
  }, [refreshCredits]);

  const openPricing = useCallback((reason?: string) => {
    setBlockedReason(reason ?? null);
    setPricingOpen(true);
  }, []);

  const closePricing = useCallback(() => {
    setPricingOpen(false);
    setBlockedReason(null);
  }, []);

  const spendCredits = useCallback(
    async (cost: number, action: string): Promise<boolean> => {
      const rounded = Math.round(cost * 100) / 100;
      if (rounded <= 0) return true;

      if (rounded > account.balance + 0.0001) {
        openPricing(
          `This action requires ${rounded.toFixed(2)} credits, but you only have ${account.balance.toFixed(2)} of your ${account.maxCredits} guest credits left.`
        );
        return false;
      }

      try {
        const res = await fetch('/api/v1/credits/spend', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cost: rounded, action }),
        });
        const data = await res.json();
        if (res.status === 402) {
          if (data.account) persistLocal(data.account);
          openPricing(data.error || 'Insufficient credits.');
          return false;
        }
        if (res.ok) {
          persistLocal(data as CreditAccountState);
          return true;
        }
      } catch {
        // Offline fallback: enforce hard cap locally
      }

      const nextBalance = Math.max(0, Math.round((account.balance - rounded) * 100) / 100);
      const next: CreditAccountState = {
        ...account,
        balance: nextBalance,
        usedTotal: Math.round((account.usedTotal + rounded) * 100) / 100,
        history: [
          {
            id: `tx-${Date.now()}`,
            action,
            cost: rounded,
            remainingAfter: nextBalance,
            timestamp: new Date().toISOString(),
          },
          ...account.history,
        ].slice(0, 50),
      };
      persistLocal(next);
      return true;
    },
    [account, openPricing]
  );

  return (
    <CreditsContext.Provider
      value={{
        account,
        loading,
        pricingOpen,
        blockedReason,
        openPricing,
        closePricing,
        spendCredits,
        refreshCredits,
      }}
    >
      {children}
    </CreditsContext.Provider>
  );
}

export function useCredits() {
  const ctx = useContext(CreditsContext);
  if (!ctx) throw new Error('useCredits must be used within CreditsProvider');
  return ctx;
}
