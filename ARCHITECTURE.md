# Báo giảng Đam San — Kiến trúc hiện hành cần bảo toàn

Đây là bản đồ kỹ thuật, không phải yêu cầu thiết kế lại hệ thống. Sự đơn giản của PRODUCT.md và DESIGN.md không làm mất các bất biến dữ liệu, bảo mật và thẩm quyền.

## Một hệ thống
React/Vite/TypeScript PWA, NestJS/Node.js, Prisma/PostgreSQL 17. Một nguồn sự thật, một lõi nghiệp vụ, một kho quyền. Không thêm V2, parser, engine tính toán, kho quyền hoặc DB song song. API nghiệp vụ hiện có là nơi kiểm tra và ghi dữ liệu; phối hợp các thao tác trong luồng nghiệp vụ gọn, không chuyển logic chính thức sang client/script.

## Miền dữ liệu
Planning (lịch năm học, lớp, TKB phiên bản, PPCT, kế hoạch hoạt động) -> Operational (ngoại lệ, phân công thay, dạy bù, hoạt động) -> Execution (tiết thực dạy/hoạt động) -> Projection (tiến độ, công nợ, định mức, thống kê) -> Official record (bảng kê, snapshot, duyệt).
Giữ ngày/tuần hiệu lực, lịch sử, phiên bản, không ghi đè dữ liệu chính thức cũ; không sửa công thức để làm UX dễ. Dùng importer hiện hữu, alias và kiểm tra xung đột thực. Giao dịch nguyên tử phù hợp, chống nhập trùng, audit tự động; không buộc người dùng nhập tham số kỹ thuật.

## Quyền và bảo mật
Capability/scope default-deny phía backend. Vai trò nghiệp vụ đơn giản ở UI ánh xạ vào quyền hiện có; quyền độc lập và lịch sử nguồn quyền phải được bảo toàn. Không tự mở B1 cutover/bootstrap, không tự cấp quyền nhạy cảm; giữ quyết định D2–D6/G1/G3/G4 áp dụng cho ngoại lệ tương ứng. Không biến ngoại lệ thành luồng mặc định. Giữ xác thực, CSRF, session, đổi mật khẩu đầu tiên, cô lập dữ liệu theo phạm vi, truy vết. AI tắt, không mở cổng AI mới.

## Hạ tầng và delivery
Repository hvtnguyenson-code/baogiang-damsan, domain baogiang.dtnt-damsan.edu.vn, API loopback 3100, PostgreSQL Báo giảng riêng (5434 theo hồ sơ hiện hành). Cùng VPS Windows Server nhưng tuyệt đối không động hệ thống Nội trú, port 3000, DB, tiến trình, task hoặc cấu hình của hệ thống khác. Đọc đúng runbook khi làm hạ tầng, không dựa vào SHA cũ trong tài liệu. Source release từ GitHub exact green main, không copy working tree; CI/CD hiện hành. Schema dùng Prisma Migrate, test DB cô lập, backup/review và quyền production riêng. Không reset production, không restart PostgreSQL/VPS hoặc kill tất cả node.exe.
- [Addendum môi trường v1.3](docs/specifications/PA-B-VPS-PostgreSQL-v1.3-IMPLEMENTATION-ADDENDUM.md).
- [ADR-005](docs/decisions/ADR-005-OFFICIAL-VPS-CI-CD.md).
- [CI budget policy](docs/governance/CI-WORKFLOW-BUDGET-AND-NONINTERRUPTION-POLICY.md).
- [Bản đồ kỹ thuật và hồ sơ chi tiết](docs/README.md).

Mọi thay đổi schema, thẩm quyền, công thức, hạ tầng hoặc cơ chế phát hành phải có lý do nghiệp vụ/kỹ thuật cụ thể, đánh giá ảnh hưởng, kiểm thử phù hợp và quyền rõ ràng. Không mở rộng phạm vi vì tiện refactor.
