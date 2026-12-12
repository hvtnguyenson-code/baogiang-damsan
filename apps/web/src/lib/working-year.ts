import { createContext, useContext } from 'react';

export interface WorkingYear {
  enabled: boolean;
  yearId: string;
  selectYear(id: string): void;
}

export const WorkingYearContext = createContext<WorkingYear>({ enabled: false, yearId: '', selectYear: () => undefined });
export const useWorkingYear = () => useContext(WorkingYearContext);

/** A stored year is a preference, not authority. Always validate it against this page's options. */
export function pickWorkingYear(
  years: readonly { id: string }[], working: WorkingYear, fallback = '',
): string {
  if (working.enabled) {
    if (years.some(year => year.id === working.yearId)) return working.yearId;
    if (years.length === 1) return years[0].id;
    return '';
  }
  return years.some(year => year.id === fallback) ? fallback : '';
}
