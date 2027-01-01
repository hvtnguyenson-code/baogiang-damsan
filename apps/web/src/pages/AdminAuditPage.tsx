import { useEffect, useState, useCallback, useMemo } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { formatVnDateTime } from '../lib/date';
import { matchesVi } from '../lib/search';
import type { AuditLogItem } from '../types';

export function AdminAuditPage() {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const data = await apiRequest<{ logs: AuditLogItem[] }>('/api/admin/audit-logs?limit=250');
      setLogs(data.logs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được nhật ký.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const filteredLogs = useMemo(
    () =>
      logs.filter((log) =>
        matchesVi(search, log.actor?.fullName, log.actor?.username, log.summary, log.action),
      ),
    [logs, search],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0f172a]">Nhật ký hệ thống</h1>
          <p className="text-sm text-[#334155]">
            Tự động ghi nhận các thao tác đăng nhập, quản lý tài khoản và thay đổi chuyên môn ({filteredLogs.length}
            {filteredLogs.length !== logs.length ? ` / ${logs.length}` : ''} bản ghi).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-72">
            <Search className="w-4 h-4 text-[#475569] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm nhanh người dùng, nội dung, mã..."
              style={{ paddingLeft: '2.5rem' }}
              className="ds-input"
            />
          </div>
          <button
            type="button"
            onClick={() => void load(false)}
            disabled={refreshing}
            className="ds-btn-secondary shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded bg-[#fff1f2] border border-[#9f1239] text-[#9f1239] text-sm font-medium">
          {error}
        </div>
      )}

      <div className="ds-card overflow-x-auto">
        <table className="w-full text-sm text-left border-collapse">
          <thead className="bg-[#1e293b] text-white">
            <tr>
              <th className="px-4 py-3 font-semibold whitespace-nowrap">Thời gian</th>
              <th className="px-4 py-3 font-semibold whitespace-nowrap">Người thực hiện</th>
              <th className="px-4 py-3 font-semibold">Nội dung thao tác</th>
              <th className="px-4 py-3 font-semibold whitespace-nowrap">Mã sự kiện</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#cbd5e1]">
            {loading && logs.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-[#475569]">
                  Đang tải nhật ký...
                </td>
              </tr>
            ) : filteredLogs.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-[#475569]">
                  Không có bản ghi nhật ký nào phù hợp.
                </td>
              </tr>
            ) : (
              filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-[#f8fafc]">
                  <td className="px-4 py-2.5 font-mono text-xs text-[#334155] whitespace-nowrap">
                    {formatVnDateTime(log.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {log.actor ? (
                      <div>
                        <div className="font-semibold text-[#0f172a]">{log.actor.fullName}</div>
                        <div className="text-xs font-mono text-[#475569]">{log.actor.username}</div>
                      </div>
                    ) : (
                      <span className="text-[#475569]">Hệ thống</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-[#0f172a]">{log.summary}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-[#475569] whitespace-nowrap">
                    {log.action}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
