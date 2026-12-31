# Báo giảng Đam San (V2)

Hệ thống Báo giảng và Thống kê Tiết dạy Tự động (V2 tinh gọn) — Trường PTDTNT THPT Đam San.

- **Production:** https://baogiang.dtnt-damsan.edu.vn
- **Công nghệ:** Express 4 · TypeScript · Prisma 5 · PostgreSQL 17 · React 18 · Vite 5 · Tailwind CSS 3
- **Workspaces:** `apps/api` (`@baogiang/api`) và `apps/web` (`@baogiang/web`)

## Tài liệu quan trọng

- Quy tắc kiến trúc, nghiệp vụ và rào chắn an toàn VPS (bắt buộc đọc trước khi sửa code): [AGENTS.md](AGENTS.md)
- Thiết kế giao diện chuẩn: [DESIGN.md](DESIGN.md)
- Hướng dẫn triển khai VPS: [docs/HUONG-DAN-TRIEN-KHAI-VPS.md](docs/HUONG-DAN-TRIEN-KHAI-VPS.md)

## Chạy nhanh trên máy local

1. Sao chép `.env.example` thành `.env` và cấu hình `DATABASE_URL` (PostgreSQL 17), `SESSION_SECRET`.
2. Cài phụ thuộc và sinh Prisma Client:
   ```bash
   npm install
   npm run prisma:generate
   ```
3. Đồng bộ schema và (chỉ trên DB thử nghiệm trống) nạp dữ liệu mẫu:
   ```bash
   npm run prisma:push
   npm run prisma:seed
   ```
4. Chạy backend và frontend (2 terminal):
   ```bash
   npm run dev:api   # http://127.0.0.1:3100
   npm run dev:web   # http://127.0.0.1:5173
   ```

## Kiểm tra & Build

```bash
npx prisma generate --schema=prisma/schema.prisma
npm run typecheck
npm run build
```

## Scripts chính (`package.json` gốc)

| Lệnh | Mô tả |
| --- | --- |
| `npm run dev:api` | Chạy backend Express (`tsx watch src/index.ts`) |
| `npm run dev:web` | Chạy frontend Vite (`http://127.0.0.1:5173`) |
| `npm run typecheck` | Kiểm tra TypeScript cho cả `apps/api` và `apps/web` |
| `npm run build` | Build production cho cả `apps/api` và `apps/web` |
| `npm run prisma:generate` | Sinh Prisma Client từ `prisma/schema.prisma` |
| `npm run prisma:push` | Đồng bộ schema Prisma lên DB (không dùng `--force-reset` trên DB thật) |
| `npm run prisma:seed` | Nạp dữ liệu mẫu (`prisma/seed.ts`) |

## Lưu trữ phiên bản V1

Phiên bản V1 trước khi cắt chuyển sang V2 được lưu trữ nguyên vẹn tại Git tag `v1-final`.
