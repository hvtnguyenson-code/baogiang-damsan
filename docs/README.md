# Bản đồ tài liệu — đọc theo nhiệm vụ, không đọc tràn lan

## Điểm vào duy nhất
Đọc [AGENTS.md](../AGENTS.md) trước mọi nhiệm vụ. Đọc [PRODUCT.md](../PRODUCT.md), [ARCHITECTURE.md](../ARCHITECTURE.md), [trạng thái hiện hành](governance/CURRENT-PROJECT-STATUS.md); nhiệm vụ UI đọc [DESIGN.md](../DESIGN.md) và [prototype](prototypes/ui-reference-phuong-an-b.html). Chỉ mở tài liệu chi tiết khi phạm vi nhiệm vụ cần.

## Phân loại hiệu lực
| Nhóm | Vai trò |
|---|---|
| Root AGENTS / PRODUCT / ARCHITECTURE / DESIGN | Chỉ dẫn điều hành hiện hành; không tự diễn giải mở rộng |
| governance/CURRENT-PROJECT-STATUS.md | Trạng thái hiện tại; Git/GitHub là nguồn HEAD và CI |
| governance/PRE-PILOT-TASK-REGISTER.md và TRACEABILITY-MATRIX | Hồ sơ task/phạm vi, dependency, traceability; tra cứu đúng mục |
| governance/PRE-PILOT-PRODUCT-BASELINE.md | Chi tiết phạm vi đã đăng ký, đọc theo miền |
| governance/CI-WORKFLOW-BUDGET-AND-NONINTERRUPTION-POLICY.md và MAJOR-TASK-DOCUMENTATION-SYNC-PROTOCOL.md | Quy định delivery/an toàn hiện hành trong phạm vi liên quan |
| specifications/ | Đặc tả nguồn, yêu cầu chi tiết, addendum hạ tầng; đối chiếu đúng mục |
| decisions/ | ADR đã chấp thuận còn hiệu lực về bất biến kỹ thuật/nghiệp vụ chi tiết; các ADR cũ không tự tạo thêm thủ tục UI |
| requirements/ | Chi tiết theo phân hệ; quyết định PO mới hơn thắng luồng thông thường cũ; bản draft/audit/closure không phải yêu cầu độc lập |
| operations/ | Runbook khi làm hạ tầng, release, backup/restore |
| design/ và prototypes/ | Prototype là căn cứ bố cục/luồng; UI checklist chỉ bổ trợ; DESIGN.md điều hành |
| phase-reports/, handover/, recovery/, tasks/, PROJECT_CONTEXT.md | Hồ sơ quá trình/lịch sử, bằng chứng và chi tiết công việc; không là bộ chỉ dẫn mặc định. Task đang mở tra đúng mục đã đăng ký |
| policies/ | Chính sách AI khi có nhiệm vụ AI được duyệt, AI vẫn OFF |

Không chuyển hàng loạt đường dẫn vật lý của hồ sơ cũ vì test, runbook, skill và liên kết chéo đang tham chiếu chúng. Lưu trữ theo phân loại hiệu lực tại chỗ; lịch sử trạng thái được tách riêng. Không xóa bằng chứng, không nâng tài liệu lịch sử thành chỉ dẫn hiện hành chỉ vì nó có chữ MUST hoặc CLOSED.

## Tra cứu theo công việc
- Tài khoản/quyền: PRODUCT, quyết định PO 08/11 + bổ sung 11–12/12, quyết định D2–D6 liên quan, code users/capabilities/authorization.
- Lịch/TKB: đặc tả mục 6–7, ADR-047, tài liệu P2-030/P2-040/P2-050, code timetable-import/timetables.
- PPCT/dạy thay/dạy bù: đặc tả mục 8–9, ADR-048/056 và yêu cầu theo miền, code ppct/operational-overlays/teaching-executions/progress-debt.
- GDĐP/HĐTN-HN: đặc tả mục 11, ADR-050/052, yêu cầu P4, code programme-planning.
- Định mức/bảng kê: đặc tả mục 10/12, ADR-057, business-configuration/official-workload/reporting-statements.
- Hạ tầng/CI: ARCHITECTURE, addendum v1.3, runbook liên quan, CI policy; không mở hồ sơ UI nếu không liên quan.

Nếu có xung đột về thẩm quyền hoặc công thức chưa được giải quyết, nêu chính xác điều khoản và hỏi PO chỉ cho điểm cần quyết định. Không lấy mâu thuẫn lịch sử làm cớ ngừng toàn bộ nhiệm vụ hoặc xây thêm cơ chế.
