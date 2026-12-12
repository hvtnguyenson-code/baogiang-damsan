import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { WorkingYearContext } from '../lib/working-year';

export function WorkingYearProvider({ userId, enabled, children }: { userId: string; enabled: boolean; children: ReactNode }) {
  const storageKey = 'baogiang:working-year:' + userId;
  const [yearId, setYearId] = useState(() => {
    if (!enabled || !userId) return '';
    try { return localStorage.getItem(storageKey) ?? ''; } catch { return ''; }
  });
  const selectYear = useCallback((id: string) => {
    if (!enabled || !userId) return;
    setYearId(id);
    try {
      if (id) localStorage.setItem(storageKey, id);
      else localStorage.removeItem(storageKey);
    } catch { /* the selection remains usable in this session */ }
  }, [enabled, userId, storageKey]);
  const value = useMemo(() => ({ enabled, yearId: enabled ? yearId : '', selectYear }), [enabled, yearId, selectYear]);
  return <WorkingYearContext.Provider value={value}>{children}</WorkingYearContext.Provider>;
}
