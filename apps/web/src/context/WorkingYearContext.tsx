import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest } from '../lib/api';
import { useAuth } from './AuthContext';

export interface AcademicYearSummary {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  _count?: { weeks: number; classes: number; timetableVersions: number };
}

interface WorkingYearContextValue {
  years: AcademicYearSummary[];
  selectedYearId: string;
  selectedYear: AcademicYearSummary | null;
  setSelectedYearId: (id: string) => void;
  refreshYears: () => Promise<void>;
  loadingYears: boolean;
}

const WorkingYearContext = createContext<WorkingYearContextValue | null>(null);
const STORAGE_KEY = 'baogiang_v2_working_year_id';

export function WorkingYearProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [years, setYears] = useState<AcademicYearSummary[]>([]);
  const [selectedYearId, setSelectedYearIdState] = useState<string>('');
  const [loadingYears, setLoadingYears] = useState(false);

  const setSelectedYearId = useCallback((id: string) => {
    setSelectedYearIdState(id);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // ignore storage errors
    }
  }, []);

  const refreshYears = useCallback(async () => {
    if (!user) return;
    setLoadingYears(true);
    try {
      const res = await apiRequest<{ years: AcademicYearSummary[] }>('/api/setup/years');
      setYears(res.years);
      setSelectedYearIdState((prev) => {
        const stored = prev || (typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) || '' : '');
        if (stored && res.years.some((y) => y.id === stored)) {
          return stored;
        }
        const current = res.years.find((y) => y.isCurrent) ?? res.years[0];
        return current?.id ?? '';
      });
    } catch {
      setYears([]);
    } finally {
      setLoadingYears(false);
    }
  }, [user]);

  useEffect(() => {
    if (user && !user.mustChangePassword) {
      void refreshYears();
    } else {
      setYears([]);
      setSelectedYearIdState('');
    }
  }, [user, refreshYears]);

  const selectedYear = years.find((y) => y.id === selectedYearId) ?? null;

  return (
    <WorkingYearContext.Provider
      value={{ years, selectedYearId, selectedYear, setSelectedYearId, refreshYears, loadingYears }}
    >
      {children}
    </WorkingYearContext.Provider>
  );
}

export function useWorkingYear(): WorkingYearContextValue {
  const ctx = useContext(WorkingYearContext);
  if (!ctx) throw new Error('useWorkingYear phải được dùng bên trong WorkingYearProvider.');
  return ctx;
}
