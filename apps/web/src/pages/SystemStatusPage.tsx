import { useEffect, useState } from 'react';
import { Activity, Database, Users, Calendar, RefreshCw } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import type { SystemStatusData } from '../types';

export function SystemStatusPage() {
  const [data, setData] = useState<SystemStatusData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<SystemStatusData>('/api/admin/system-status');
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không kiểm tra được trạng thái hệ thống.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0f172a]">Trạng thái hệ thống</h1>
          <p className="text-sm text-[#334155]">
            Kiểm tra sức khỏe API, kết nối PostgreSQL (cổng 5434) và tổng quan dữ liệu.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="ds-btn-secondary">
          <RefreshCw className="w-4 h-4" />
          <span>Kiểm tra lại</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded bg-[#fff1f2] border border-[#9f1239] text-[#9f1239] text-sm font-medium">
          {error}
        </div>
      )}

      {loading || !data ? (
        <div className="ds-card p-6 text-sm text-[#475569]">Đang kiểm tra kết nối...</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="ds-card p-4 border-l-4 border-l-[#065f46]">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
              <Activity className="w-4 h-4 text-[#065f46]" />
              MÁY CHỦ API
            </div>
            <div className="text-xl font-bold text-[#065f46] mt-1">Hoạt động tốt</div>
            <div className="text-xs font-mono text-[#475569] mt-1">
              v{data.version} · Node {data.nodeVersion}
            </div>
          </div>

          <div className="ds-card p-4 border-l-4 border-l-[#2563eb]">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
              <Database className="w-4 h-4 text-[#2563eb]" />
              POSTGRESQL
            </div>
            <div className="text-xl font-bold text-[#0f172a] mt-1 font-mono">{data.dbLatencyMs} ms</div>
            <div className="text-xs text-[#475569] mt-1">Kết nối ổn định</div>
          </div>

          <div className="ds-card p-4 border-l-4 border-l-[#0f766e]">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
              <Users className="w-4 h-4 text-[#0f766e]" />
              TÀI KHOẢN
            </div>
            <div className="text-xl font-bold text-[#0f172a] mt-1 font-mono">
              {data.counts.activeUsers} / {data.counts.totalUsers}
            </div>
            <div className="text-xs text-[#475569] mt-1">Đang hoạt động / Tổng số</div>
          </div>

          <div className="ds-card p-4 border-l-4 border-l-[#78350f]">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#475569]">
              <Calendar className="w-4 h-4 text-[#78350f]" />
              NĂM HỌC &amp; NHẬT KÝ
            </div>
            <div className="text-xl font-bold text-[#0f172a] mt-1 font-mono">
              {data.counts.totalYears} năm học
            </div>
            <div className="text-xs text-[#475569] mt-1">
              {data.counts.totalAuditLogs} dòng nhật ký
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
