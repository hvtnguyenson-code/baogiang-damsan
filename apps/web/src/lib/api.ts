export class ApiError extends Error {
  status: number;
  warnings?: string[];
  constructor(status: number, message: string, warnings?: string[]) {
    super(message);
    this.status = status;
    this.warnings = warnings;
  }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
    const msg =
      typeof obj.error === 'string'
        ? obj.error
        : 'Không thể kết nối máy chủ. Vui lòng thử lại.';
    const warnings = Array.isArray(obj.warnings) ? (obj.warnings as string[]) : undefined;
    throw new ApiError(res.status, msg, warnings);
  }

  return data as T;
}

export async function apiUpload<T>(path: string, formData: FormData): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    body: formData,
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const obj = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
    const msg =
      typeof obj.error === 'string'
        ? obj.error
        : 'Không thể tải tệp lên máy chủ. Vui lòng thử lại.';
    const warnings = Array.isArray(obj.warnings) ? (obj.warnings as string[]) : undefined;
    throw new ApiError(res.status, msg, warnings);
  }

  return data as T;
}
