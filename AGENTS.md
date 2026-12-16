# AGENTS.md — Quy định bắt buộc của Báo giảng Đam San

**Mọi agent phải đọc toàn bộ file này trước khi phân tích, thiết kế, lập trình, review hoặc sửa tài liệu.** Áp dụng từ 16/12/2026 cho mọi nhiệm vụ, không chỉ P5-057. Đây là quy tắc dự án; không thay thế quyền công cụ, chính sách an toàn hoặc phê duyệt production.

## 1. Đọc đúng nguồn, không đọc tràn lan
1. Đọc file này, [PRODUCT.md](PRODUCT.md), [ARCHITECTURE.md](ARCHITECTURE.md), phần trạng thái hiện hành tại [CURRENT-PROJECT-STATUS.md](docs/governance/CURRENT-PROJECT-STATUS.md).
2. Nếu làm UI, đọc [DESIGN.md](DESIGN.md), [prototype gốc](docs/prototypes/ui-reference-phuong-an-b.html) và skill UI hiện hữu. Không thay thiết kế đã chốt bằng mẫu dashboard tùy ý.
3. Tra cứu đúng task/phạm vi/dependency trong register/traceability và tài liệu chi tiết theo [docs/README.md](docs/README.md). Không đọc hàng loạt phase report, draft hay handover để tìm chỉ dẫn.
4. Kiểm tra đường dẫn repo, git status, HEAD, main mới nhất và nhánh/PR liên quan trực tiếp. Không dùng SHA cũ trong tài liệu làm trạng thái Git hiện tại. Trước khi sửa, ghi ngắn: đã đọc AGENTS.md, baseline, task, phạm vi và luồng người dùng đích.

Thứ tự áp dụng: quyết định PO hiện hành -> bộ tài liệu điều hành gốc -> đặc tả và ADR liên quan (giữ công thức, quyền, lịch sử, an toàn) -> hồ sơ lịch sử. Yêu cầu cũ về thủ tục thường ngày không được lấn át định hướng mới. Xung đột thật về thẩm quyền, công thức, an toàn phải chỉ rõ và xử lý đúng phạm vi; không tự suy ra quy định mới.

## 2. Triết lý không được vi phạm
- Công cụ nội bộ một trường THPT: **đủ dùng, đơn giản, linh hoạt, ổn định** như Quản lí nội trú. Prototype Báo giảng gốc là căn cứ bố cục và luồng nghiệp vụ, không phải mã production.
- Một lõi, một DB, một kho quyền, một giao diện chính theo vai trò. Không V2 song song, engine/parser/framework mới hoặc migration nếu không chứng minh cần thiết và được giao phạm vi.
- Người dùng chọn/nhập -> Lưu -> kết quả. Nhập hàng loạt: tự nhận diện, xem lỗi và thay đổi, xác nhận một lần theo thẩm quyền. Tự động hóa kiểm tra, audit, trạng thái kỹ thuật ở backend. Không yêu cầu terminal, UUID, capability, fingerprint, nhập lại dữ liệu, giấy tờ hay duyệt lặp lại nghiệp vụ thông thường.
- Giữ các phê duyệt có giá trị nghiệp vụ, bảo mật, lịch sử, chống xung đột, quyền độc lập và số liệu đúng; không lấy đơn giản hóa làm cớ hạ bảo vệ. Không hardcode tham số vận hành.
- Không thêm tính năng ngoài nhiệm vụ. Ưu tiên bỏ bớt bước và dùng lại thành phần có sẵn. Không chữa một nút bằng thiết kế thêm một hệ thống.

## 3. Cách làm việc
ChatGPT trực tiếp kiểm kê, thiết kế, lập trình và kiểm thử. Codex review độc lập read-only, xhigh; Antigravity chỉ khi PO giao hoặc có lý do rõ ràng. Chỉ báo kết quả có bằng chứng; không phân mảnh để liên tục xin xác nhận việc thông thường đã được giao. Không vượt quyền MCP hoặc đổi công cụ để né giới hạn.
- Một nhiệm vụ đã đăng ký -> một nhánh hoạt động -> một PR. Reuse nhánh đang mở, không tạo nhánh sửa nối tiếp; giữ thay đổi người dùng. P5-057/T56 là nhiệm vụ cải tổ vận hành hiện có, không mở chương trình mới.
- Kiểm tra toàn bộ đường ảnh hưởng, chọn cách đơn giản nhất, sửa tập trung; review kết quả thực tế. Kiểm thử tương xứng: lint/typecheck, unit, integration PostgreSQL cô lập và E2E thật khi thay đổi luồng. Không dùng DB production để test.
- Chạy local trước push, kiểm tra diff và file staged; không push khi bất kỳ workflow của cùng PR còn chờ/chạy; không dùng CI làm debugger, cancel/rerun/dispatch để né lỗi; không reset/clean/stash/rebase/amend/squash/force-push. Tuân thủ [CI policy](docs/governance/CI-WORKFLOW-BUDGET-AND-NONINTERRUPTION-POLICY.md).
- Ghi trạng thái task và evidence vào register/status, cập nhật traceability khi thay đổi claim. Không orphan deferral. Merge chưa phải CLOSED; tuân thủ [quy trình closure](docs/governance/MAJOR-TASK-DOCUMENTATION-SYNC-PROTOCOL.md) và dependency. Không tạo tài liệu/quy định mới cho từng chỉnh sửa nhỏ.

## 4. Bảo vệ dữ liệu và phát hành
Không đọc/in secret, .env, token, dump, SSH key; không commit credential. Không tác động Nội trú/DamSanV5 hoặc hạ tầng dùng chung ngoài phạm vi. Không tự mở B1/cutover/AI, đổi quyền nhạy cảm, migration, merge, deploy hoặc ghi production ngoài phê duyệt riêng. Release theo exact green main và pipeline hiện có; kiểm tra đúng release/health, chỉ restart Báo giảng, không reboot VPS/restart PostgreSQL/kill tất cả node.exe. Giữ backup và rollback đúng phạm vi khi cần. Chi tiết ở ARCHITECTURE.md và runbook liên quan.

## 5. Nghiệm thu theo công việc thật
Mỗi nhiệm vụ phải chứng minh người có thẩm quyền hoàn thành tác vụ trên giao diện, ít bước, rõ lỗi, desktop/mobile phù hợp, không cần AI hay terminal. Test/review/CI xanh chỉ là bằng chứng kỹ thuật. Không tuyên bố pilot-ready trước nghiệm thu P5-057/P6-050. Khi bàn giao, ghi kết quả, hạn chế, việc còn mở và đường dẫn file; không sinh thêm hệ thống tài liệu song song.
