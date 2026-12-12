# P5-057 / WS1 — Quyết định PO ngày 08/11/2026: ghi nhận trách nhiệm, không yêu cầu minh chứng hành chính

**Trạng thái:** ACCEPTED — chính sách nghiệp vụ D2–D3. Văn bản này **thay thế các yêu cầu nhập hoặc kiểm tra giấy tờ nhân sự** trong các bản dự thảo D2–D3 ngày 07/11/2026. Các rào bảo mật nghiệp vụ và ranh giới triển khai chưa thay đổi.

## 1. Mục tiêu

Báo giảng là công cụ hỗ trợ nhà trường theo dõi tiến trình dạy học, phân công chuyên môn, kê khai tiết dạy và kiểm tra tiến độ, không phải hệ thống ký/lưu trữ quyết định hành chính.

**Không bắt buộc** số/ký hiệu quyết định, ngày ban hành, người ký, bản quét, tệp tải lên, hoặc xác minh văn bản bổ nhiệm/miễn nhiệm trước khi giao quyền. Không dựng luồng ký số hoặc duyệt hồ sơ pháp lý cho D2–D3.

## 2. Thao tác tối thiểu

Người có thẩm quyền đăng nhập, chọn nhân sự, chọn chức trách/quyền và phạm vi, xem trước quyền sẽ được thêm/thu hồi, sau đó xác nhận. **Ghi chú tùy chọn**; không bắt buộc cung cấp lý do bổ nhiệm/miễn nhiệm thông thường.

Backend tự lưu: (1) tài khoản **người quyết định và xác nhận**, (2) tài khoản bị tác động, (3) bổ nhiệm/miễn nhiệm/cấp/thu hồi/chuyển giao, (4) chức trách và quyền/phạm vi bị tác động, (5) thời điểm xác nhận theo máy chủ, (6) nguồn cấp/thu hồi và trạng thái hiệu lực trước/sau. Các trường idempotency, revision, fingerprint, projection, audit vẫn là nội bộ, không bắt người dùng nhập.

Không cho nhập tên 'người quyết định' dưới dạng chữ tự do để mạo nhận quyết định: hệ thống lấy danh tính từ **phiên đăng nhập đã xác thực**. Người thao tác hộ chỉ có thể chuẩn bị bản nháp; **người thực sự có thẩm quyền phải xác nhận** nếu hai người khác nhau. Trong phạm vi UI tối giản chưa hỗ trợ thao tác hộ, người quyết định chính là người bấm xác nhận.

## 3. Thẩm quyền và an toàn

- Admin bổ nhiệm và miễn nhiệm PHT; không tự bổ nhiệm bản thân, không bổ nhiệm/miễn nhiệm TTCM.
- PHT bổ nhiệm và miễn nhiệm TTCM theo phạm vi chuyên môn; không tự bổ nhiệm/miễn nhiệm bản thân hoặc cấp quyền kỹ thuật.
- Người có thẩm quyền quyết định thay đổi quyền học thuật thì chỉ được cấp/thu hồi đúng phạm vi và danh mục cho phép. Generic capability endpoint không được là đường vòng.
- Quyền hiệu lực **ngay khi xác nhận thành công trên máy chủ**, không hồi tố.
- Thu hồi một chức trách chỉ chấm dứt **nguồn quyền thuộc chức trách đó**; giữ quyền giáo viên nền tảng và quyền có nguồn độc lập, cùng lịch sử audit.
- Dữ liệu quyền legacy không rõ nguồn không được tự động suy diễn và thu hồi.
- Với can thiệp khẩn cấp Hiệu trưởng **D4**, quy tắc lý do, thời hạn và thông báo PHT vẫn áp dụng riêng; không nhầm với bổ nhiệm thông thường.

## Bổ sung quyết định PO ngày 11/12/2026 — vận hành nội bộ, không thiết kế cấp doanh nghiệp

- Tiêu chí nghiệm thu chính: giáo viên và cán bộ nhà trường sử dụng được ngay trong nghiệp vụ thực tế; thao tác quen thuộc, ít bước như Quản lí nội trú. Không dùng số lượng lớp kỹ thuật, gate hoặc tài liệu làm thước đo hoàn thành.
- Admin nhập họ tên, tên đăng nhập, mật khẩu ban đầu và chọn vai trò; email, điện thoại, mã nhân sự không bắt buộc. Quyền có hiệu lực ngay sau khi lưu; giữ đổi mật khẩu lần đầu. Một HT, một PHT phụ trách chuyên môn; chỉ PHT đó bổ nhiệm/miễn nhiệm TTCM, mỗi tổ một tổ trưởng.
- Một luồng giao chức trách thông thường, sử dụng kho quyền và kiểm tra thẩm quyền hiện hữu. Không bổ sung cơ chế phân quyền song song, bootstrap, xác nhận nhiều cấp, lịch bổ nhiệm hoặc bảng dữ liệu mới nếu không có nhu cầu nghiệp vụ cụ thể. Quyền legacy có sẵn không tự ý xóa; phát hiện xung đột thì xử lý dữ liệu theo đúng thẩm quyền, không tạo thêm quyền trùng. Giữ các đường tương thích cũ đã được bảo vệ, không mở rộng thành luồng vận hành mới.
- PHT có một nơi lưu cấu hình định mức, kiêm nhiệm, kết nối danh mục tổ/môn/phân công. Giá trị định mức do trường thiết lập, không mặc định cứng trong nghiệp vụ; ngày hiệu lực của cấu hình cần giữ để bảo toàn thống kê lịch sử. Luồng lưu định mức thông thường không đi qua bản nháp/công bố riêng. Tra cứu lịch sử, sửa sai lịch sử và xử lý bản nháp còn lại là chức năng ngoại lệ, thu gọn khỏi màn hình chính.
- Giữ lõi tính toán, dữ liệu, audit và an toàn phân quyền; không mở rộng sang các hệ thống khác. ChatGPT trực tiếp sửa và kiểm thử; Codex review độc lập read-only xhigh. Không coi kết quả test hoặc review tĩnh là nghiệm thu production.
- Khi thiết kế cũ mâu thuẫn với nguyên tắc thực dụng trên, ưu tiên quyết định PO mới này cho phạm vi tạo tài khoản, giao chức trách thông thường và thiết lập định mức. Không tự mở rộng sang các nghiệp vụ chuyên môn khác. P5-057/T56 vẫn IN_PROGRESS cho đến khi hoàn tất kiểm thử và nghiệm thu thực tế.

## 4. Tác động tiến độ

**G-D2b** (chứng cứ nhân sự) và **G-D3c** (ngày hiệu lực văn bản) được đóng bằng quyết định PO này. Các gate còn lại về policy từng capability nhạy cảm, phân quyền đúng actor/target/scope, nguồn quyền B1, race/idempotency, hồi quy API và UAT vẫn phải kiểm thử. WS1 chưa được kết luận hoàn thành; không có quyền backend mới tự động được cấp chỉ vì thay đổi tài liệu.

Quy tắc giao hàng: **một nhánh, một commit, một PR**, chạy kiểm thử local rồi mới push; CI xanh và review mới merge, chỉ dùng auto-deploy hiện hữu.


## Quyết định bổ sung 12/12/2026

Phạm vi đơn giản hóa được mở rộng sang toàn bộ giao diện vận hành chuyên môn theo [P5-057 — Cải tổ nghiệp vụ nội bộ](P5-057-INTERNAL-SCHOOL-OPERABILITY-20261212.md). Quyết định mới ưu tiên nghiệp vụ nội bộ và thay thế các yêu cầu cũ mâu thuẫn về luồng thao tác thông thường; giữ thẩm quyền, audit, lịch sử, an toàn dữ liệu, P5-057/T56 IN_PROGRESS.
