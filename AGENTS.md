# AGENTS.md — Quy tắc chuẩn cho mọi AI làm việc trên Báo giảng Đam San (V2)

> Áp dụng bắt buộc cho mọi công cụ AI (ChatGPT/Codex, Antigravity IDE, Gemini, Claude) khi đọc, sửa, kiểm thử hoặc phát hành trên repo `hvtnguyenson-code/baogiang-damsan`.

---

## 1. Tổng quan & Kiến trúc V2 đang chạy Production

- **Tên miền Production:** `https://baogiang.dtnt-damsan.edu.vn`
- **Repository duy nhất:** `hvtnguyenson-code/baogiang-damsan`
- **Thư mục local chuẩn:** `D:\baogiang-damsan` (nhánh chính `main`; bản V1 cũ đã lưu trữ tại Git tag `v1-final`)
- **Công nghệ V2 tinh gọn:**
  - Backend: **Express 4** (`^4.21.2`) + TypeScript (`^5.6.3`) + Zod + ExcelJS + Multer
  - Database & ORM: **PostgreSQL 17** + **Prisma 5** (`^5.22.0`)
  - Frontend: **React 18** (`^18.3.1`) + **Vite 5** (`^5.4.11`) + **Tailwind CSS 3** (`^3.4.15`) + React Router 6 + Lucide React
- **Workspaces (`package.json` gốc):** đúng 2 workspace:
  - `@baogiang/api` (`apps/api`, entry point `src/index.ts` → build `dist/index.js`; kèm shim tương thích VPS `apps/api/dist/apps/api/src/main.js` được tạo trong `scripts/deploy/windows/install-release.ps1`)
  - `@baogiang/web` (`apps/web`, dev server `http://127.0.0.1:5173`)
- **Xác thực & Runtime:** dùng **`bcryptjs`** (`^2.4.3`) và biến môi trường **`SESSION_SECRET`**.
  - **KHÔNG** dùng NestJS, **KHÔNG** dùng `argon2`, **KHÔNG** dùng `packages/contracts`, **KHÔNG** dùng `prisma/migrations/` (V2 quản lý schema bằng `prisma db push`).
- **Đúng 19 model Prisma lõi (`prisma/schema.prisma`, schema `public`, không dùng `@@map`):**
  1. `User`
  2. `SubjectGroup`
  3. `Subject`
  4. `DutyCatalog`
  5. `AuditLog`
  6. `AcademicYear`
  7. `AcademicWeek`
  8. `SchoolClass`
  9. `TimeSlot`
  10. `TeachingAssignment`
  11. `DutyAssignment`
  12. `TimetableVersion`
  13. `TimetableEntry`
  14. `PpctLesson`
  15. `ScheduleChange`
  16. `SpecialActivity`
  17. `WorkloadRule`
  18. `ReportingStatement`
  19. `Notification`

---

## 2. Nguồn sự thật & Quy tắc nghiệp vụ BẮT BUỘC (cấm làm sai lệch)

1. **Một nguồn sự thật tính tiết (`apps/api/src/lib/teaching-engine.ts` — `buildYearTeachingLedger`):**
   - Mọi màn hình và báo cáo phải đi theo đúng một dòng dữ liệu duy nhất:
     `TKB + PPCT (CORE + SPECIALIZED Chuyên đề) + Biến động → Tiết thực dạy → Lịch báo giảng & Bảng kê`.
   - Không tự viết lại công thức tính tiết song song ở route khác hoặc ở frontend.
2. **Chuyên đề học tập & quy tắc môn đặc thù:**
   - Hỗ trợ `PpctType.SPECIALIZED` (**35 tiết/năm**) tách bạch với `CORE`.
   - Ma trận phân lớp chuyên đề 3 trạng thái **`AUTO` / `✓ Bật CĐ` / `✕ Tắt CĐ`** lưu trong `AuditLog`.
   - Quy tắc môn **Lịch sử**: **`1,5 tiết/tuần`** (52 tiết/năm).
   - Áp trần PPCT theo năm học (`ppctCapped`) và hỗ trợ gối đầu giữa năm **HK2 (Tuần 19)**.
3. **Bảng kê, ngày tháng, in ấn & xuất Excel:**
   - **Bảng kê** gom theo **tuần nguyên** (quy tắc thứ Năm, **không** chẻ tuần qua 2 tháng).
   - **Ngày tháng chuẩn Việt Nam:** `dd/mm/yyyy` (component `apps/web/src/components/DateInputVi.tsx`).
   - **In ấn chuẩn:**
     - **1 trang A4 dọc** cho Lịch báo giảng VT-SMAS eDoc (có Họ tên + Tổ chuyên môn + khu vực Chữ ký).
     - **1 trang A4 ngang** cho Bảng kê / Thống kê.
   - **Xuất Excel** đầy đủ trên 5 phân hệ (Lịch báo giảng, Bảng kê giáo viên, Duyệt/Thống kê, Biến động/Dạy bù, Hoạt động đặc thù).
4. **Hoạt động đặc thù (GDĐP & HĐTN-HN):**
   - **Theo lớp:** hệ số **`×1,0`**, cho phép chọn nhiều lớp và tự gán GVCN.
   - **Theo khối / Toàn trường:** hệ số **`×1,5`**, **không** nhân theo số lớp.
5. **Chính sách xóa ở trang Admin / Thiết lập:**
   - Xóa cứng (**hard delete**) bọc trong `prisma.$transaction`, tự gỡ liên kết khóa ngoại (FK) sạch sẽ, **không** để lại bản ghi ma hoặc dữ liệu mồ côi.

---

## 3. Tài liệu tham chiếu & Chuẩn dữ liệu đầu vào

- Thiết kế giao diện: **`DESIGN.md`** (giữ nhất quán bảng màu, typography và bố cục đã duyệt).
- Tài liệu dự án: **`docs/`**, đặc biệt hướng dẫn triển khai VPS tại **`docs/HUONG-DAN-TRIEN-KHAI-VPS.md`**.
- Chuẩn file Excel PPCT **3 sheet**:
  - `THONG_TIN` (ô **`B4`** = tên môn chuẩn)
  - `PPCT` (chương trình chính khóa — `CORE`)
  - `CHUYEN_DE` (chuyên đề học tập — `SPECIALIZED`)

---

## 4. Rào chắn an toàn VPS & Vùng CẤM ĐỤNG

- Máy chủ **VPS Windows Server 2022** chạy **dùng chung** với hệ thống **Quản lí nội trú** (`https://dtnt-damsan.edu.vn`, PostgreSQL cổng **`5433`**).
- **Báo giảng Đam San V2** chạy cô lập hoàn toàn trên:
  - API: `http://127.0.0.1:3100` (Scheduled Task `BaoGiangBackendPreDomain`, tài khoản dịch vụ `bg_api`)
  - PostgreSQL riêng: `127.0.0.1:5434/baogiang`
- **TUYỆT ĐỐI CẤM ĐỤNG** (trừ khi chủ dự án yêu cầu rõ bằng văn bản):
  - Hệ thống Quản lí nội trú (`dtnt-damsan.edu.vn`), mã nguồn, tiến trình và DB cổng **`5433`**.
  - Các workflow triển khai: `.github/workflows/deploy-vps.yml`, `.github/workflows/auto-deploy-production.yml`, `.github/workflows/deploy-production.yml`, `.github/workflows/p6-021-offhost-compatibility.yml`.
  - Toàn bộ `scripts/deploy/windows/*` (chỉ sửa tối thiểu khi chủ dự án yêu cầu).
  - Trên VPS: `C:\baogiang\shared\*`, `C:\ProgramData\BaoGiangDeploy\*`, cơ chế bảo vệ `neighbor_pid`, Nginx, TLS, cấu hình Telegram bot.
- **CẤM:** tạo repository mới, tạo service PostgreSQL mới, chạy lệnh xóa/reset DB thật (`prisma migrate reset`, `prisma db push --force-reset`, `DROP DATABASE`, `TRUNCATE`).

---

## 5. Quy trình phát triển, Git & Phát hành (1 chiều: Local → GitHub `main` → VPS)

- **Phát triển tính năng mới** (ví dụ phân hệ Tổ chuyên môn `tcm` trên nhánh `feat/tcm-module`):
  - Tách nhánh riêng từ `main`.
  - Tổ chức thành module riêng (`apps/api/src/modules/<ten>/`), **không** sửa lõi `apps/api/src/lib/teaching-engine.ts` nếu không thực sự cần.
- **Kiểm tra bắt buộc trước mọi lần commit/push:**
  ```bash
  npx prisma generate --schema=prisma/schema.prisma && npm run typecheck && npm run build
  ```
- **Vệ sinh Git & encoding:**
  - Tuyệt đối **KHÔNG** dùng `git add -A` bừa bãi; chỉ stage đúng file thuộc task.
  - **KHÔNG** commit `.env`, bí mật/token/mật khẩu, hoặc file rác untracked (`DAMSAN_CODEX_*.md`, `.tmp/`, `.worktrees/`, `test-results/`, `*.log`).
  - **KHÔNG** thêm UTF-8 BOM vào các file `.ps1`.
- **Luồng phát hành tự động (code-only):**
  - Push code-only vào `main` → `CI` (run `npm ci`, `prisma generate`, `typecheck`, `build`) → `auto-deploy-production.yml` → `deploy-vps.yml` triển khai lên VPS.
  - Luôn giữ đúng `name: CI` trong `.github/workflows/ci.yml` để các workflow deploy nhận diện.
- **Khi cần thêm bảng mới trong `prisma/schema.prisma`:**
  - **CHỈ thêm bảng mới**, không xóa/đổi cấu trúc 19 bảng lõi.
  - Luôn backup `pg_dump` DB `127.0.0.1:5434/baogiang` trước khi thao tác.
  - Áp `prisma db push` trên VPS trước khi phát hành code sử dụng bảng mới.
  - Cập nhật danh sách bảng kiểm tra trong `scripts/deploy/node/verify-release-schema.cjs` (hiện đang kiểm tra `READ ONLY` đủ 19 bảng lõi; `scripts/deploy/node/sync-capability-catalog.cjs` là no-op V2 trả `{"state":"completed","mode":"v2-no-catalog"}`).

---

## 6. Nguyên tắc cộng tác & Báo cáo

- Giao tiếp bằng **tiếng Việt ngắn gọn, trực diện**.
- Trung thực tuyệt đối với kết quả chạy thực tế: chỉ báo hoàn thành khi đã kiểm chứng trực tiếp bằng output/log/HTTP thực tế.
- **Không** đọc/in lộ nội dung `.env`, mật khẩu, token, private key hoặc dữ liệu nhạy cảm.
