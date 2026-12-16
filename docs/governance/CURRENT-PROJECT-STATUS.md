# Current Project Status — 16/12/2026

Nguồn trạng thái hiện hành ngắn gọn. Trước mọi nhiệm vụ đọc [AGENTS.md](../../AGENTS.md), [PRODUCT.md](../../PRODUCT.md), [ARCHITECTURE.md](../../ARCHITECTURE.md). Git/GitHub là nguồn exact HEAD, main, PR và CI. Tra [task register](PRE-PILOT-TASK-REGISTER.md) và [traceability](PRE-PILOT-TRACEABILITY-MATRIX.md) đúng mục; không đọc toàn bộ lịch sử theo mặc định.

## Ưu tiên duy nhất: P5-057 / T56 — IN_PROGRESS
PO yêu cầu giảm độ phức tạp, đơn giản và linh hoạt trong vận hành trên giao diện; prototype gốc là căn cứ thiết kế, Nội trú là chuẩn tham chiếu về tính thực dụng. Không thêm V2 hoặc lõi song song. Chưa đạt nghiệm thu sử dụng; P6-050 chưa đủ điều kiện teacher pilot.

Baseline kiểm kê: main ed013fd584a835cf4d1fd1f78e0bccb91f5c5e01 (merge PR #297), xác nhận qua Git ngày 16/12; không khẳng định đây là SHA production. API live/ready trả OK, DB health 87 ms tại lần kiểm tra 20:54 ngày 16/12 giờ VN. Đã kiểm kê 85 model Prisma, 41 API controller, 38 trang UI, 285 tệp docs trước tái tổ chức. Prototype gốc vẫn còn; UI hiện hành chưa tái hiện đầy đủ luồng.

## Mốc đóng nhiệm vụ chính thức gần nhất
P5-056 (T55, thông báo và Web Push): CLOSED theo register/SYNC-P5-056, nghiệm thu kỹ thuật 01/11/2026. PR #257 merge `62b6ffb85602f2be5f2d54b7ed16ad6a6fb05029`; CI main #858 (run [41264933440](https://github.com/hvtnguyenson-code/baogiang-damsan/actions/runs/41264933440)) SUCCESS, đối chiếu trực tiếp GitHub ngày 16/12. Các bản sửa phát hành #258–260 và bằng chứng production cũ nằm trong register/hồ sơ lịch sử. Không suy ra UAT thiết bị thật, P5-057 closure hoặc pilot-readiness từ mốc này.

## Việc đang làm
Tái tổ chức tài liệu dưới P5-057/T56 trước khi cải tổ runtime. Bộ điều hành gốc AGENTS/PRODUCT/ARCHITECTURE/DESIGN, bản đồ docs, trạng thái rút gọn, lịch sử giữ nguyên để tra cứu. Nhánh tài liệu riêng vì các nhánh thực thi trước đã merge; không mở task sản phẩm mới. Chưa thay đổi runtime/schema/CI/CD/production.

## Việc tiếp theo
1. Đối chiếu nguyên mẫu và Nội trú (nguồn Nội trú chưa đọc được trực tiếp, ghi rõ khi kiểm chứng); lập bản đồ từng luồng, tìm cách giảm thao tác trên chính lõi hiện có.
2. Cải tổ Admin/PHT, nhập dữ liệu trong UI, cấu hình, TKB/PPCT, công việc GV và các vai trò còn lại; không dùng script nhập tạm làm giải pháp vận hành. Giữ thẩm quyền, dữ liệu, lịch sử và công thức.
3. Nghiệm thu toàn trình bằng giao diện thật với dữ liệu cô lập; desktop/mobile, đối chiếu số liệu. Codex review độc lập; CI và release theo quyền riêng. P5-057 vẫn mở, P6-050 vẫn gated.

## Giới hạn và an toàn
Production chưa được nhập chính thức trong phiên làm việc này; chỉ kiểm tra/xác thực trước nhập. Công cụ tạm local không dùng tiếp (mismatch trạng thái tạo tài khoản, nhiều thao tác). Không tự mở B1/bootstrap/cutover, AI, migration, cấp quyền nhạy cảm hay tác động Nội trú. Các gate đã chốt về bảo mật, nguồn quyền, dữ liệu và phát hành vẫn giữ, chỉ áp dụng đúng phạm vi; không biến ngoại lệ thành điều kiện mọi thao tác.

## Hồ sơ
- [Lịch sử trạng thái trước tái tổ chức](CURRENT-PROJECT-STATUS-HISTORY-20261216.md): bản nguyên vẹn, chỉ tra cứu evidence cũ; không dùng làm trạng thái hiện tại.
- [Yêu cầu PO 12/12](../requirements/P5-057-INTERNAL-SCHOOL-OPERABILITY-20261212.md), [đặc tả](../../PRODUCT.md), [thiết kế](../../DESIGN.md).
- [Bản đồ tài liệu](../README.md).
