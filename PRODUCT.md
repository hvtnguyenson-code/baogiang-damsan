# Báo giảng Đam San — Yêu cầu sản phẩm hiện hành

Hiệu lực định hướng: 16/12/2026. Phạm vi: một trường THPT nội trú. Căn cứ: đặc tả gốc v1.2, addendum v1.3, quyết định PO 08/11, 11–12/12 và kiểm kê/định hướng PO 16/12. Đây là bản điều hành cô đọng, không thay thế công thức nghiệp vụ chi tiết hoặc tự thay đổi thẩm quyền.

## Mục tiêu bắt buộc
Đủ nghiệp vụ, đơn giản, linh hoạt, ổn định như Quản lí nội trú. Giáo viên không nhập lại dữ liệu đã biết. Hệ thống tự lập báo giảng từ TKB, PPCT, lịch và biến động; tính tiết thực dạy, định mức, công nợ và thống kê chính xác. Người dùng không phải hiểu kiến trúc kỹ thuật. Không dùng số bảng, số quyền, số test hoặc CI xanh làm thước đo khả năng vận hành.

## Vai trò và công việc
- Admin: tạo tài khoản (họ tên, tên đăng nhập, mật khẩu ban đầu, vai trò), khóa/mở, đặt lại mật khẩu, nhật ký và hệ thống. Gán HT/PHT; không làm thay nghiệp vụ chuyên môn. Lưu xong quyền thông thường có hiệu lực, đổi mật khẩu lần đầu. Không bắt nhập email, điện thoại, mã kỹ thuật.
- HT: giám sát toàn trường, báo cáo, phê duyệt theo thẩm quyền; ngoại lệ D4 giữ kiểm soát hiện hành, không duyệt lại mọi thiết lập PHT.
- PHT chuyên môn: tự thiết lập năm học, lớp, khung tiết, danh mục, định mức, quy đổi; phân công tổ/môn/lớp, GVCN, kiêm nhiệm, TTCM và điều phối; nhập TKB/PPCT/chương trình, xử lý biến động, báo cáo và thống kê. Một PHT chuyên môn; một TTCM mỗi tổ. Không yêu cầu Admin cấp thêm từng quyền; PHT không có quyền quản trị tài khoản/generic grant chỉ để chữa thiếu quyền.
- TTCM: công việc tổ, môn được giao, điều phối và thẩm định trong phạm vi đúng; giữ công việc cá nhân nếu giảng dạy.
- GV: mở lịch và báo giảng cá nhân, khai báo/xác nhận dạy thay, dạy bù, hoạt động được giao, bảng kê và thông báo. HT/PHT giảng dạy có công việc cá nhân và tuyến duyệt đúng quy định. Điều phối GDĐP/HĐTN-HN có workspace theo phạm vi phân công.

## Luồng chuẩn
- Chọn/nhập -> Lưu -> kết quả rõ ràng. Mặc định ngày hiệu lực hợp lý, cho phép điều chỉnh theo thực tế. Chỉ xác nhận riêng khi có hậu quả đáng kể hoặc yêu cầu nghiệp vụ thực sự.
- Khởi tạo/nhập hàng loạt trong ứng dụng: dùng tài liệu thật của trường; tự nhận diện dữ liệu đã có, đề xuất dữ liệu còn thiếu và phân công từ TKB; người có thẩm quyền xử lý trường hợp chưa nhận diện, xem trước thay đổi, xác nhận một lần. Không tự suy ra quyền quản lý hoặc dữ liệu không có trong nguồn. Không yêu cầu script/terminal để vận hành thường ngày. Phân tách thẩm quyền Admin và PHT, không gộp quyền hai vai trò.
- Lịch năm học: cấu hình số tuần, học kỳ, ngày học, nghỉ dài và ngoại lệ cục bộ; tự sinh tuần, không hardcode. Giữ hiệu lực lịch sử.
- TKB: tải workbook Đam San, nhận diện/đối soát, chọn tuần áp dụng, PHT xác nhận theo D6. Hệ thống thực hiện kiểm tra và chuyển trạng thái nội bộ; không bắt thao tác từng trạng thái kỹ thuật. Giữ phiên bản và dữ liệu lịch sử.
- PPCT: nhập tài liệu, tự nối lớp/môn/tiết, hiển thị tên bài và tiến độ tự động. Giữ CORE/chuyên đề, mạch PPCT của lớp độc lập với công nợ giáo viên; không tiêu thụ PPCT khi nghỉ theo quy định.
- Dạy thay, quản lớp, dạy bù: chọn tiết, người, thời gian; tự lọc xung đột và tính hệ quả. Không cộng trùng, đúng người thực dạy.
- GDĐP/HĐTN-HN: phân công theo phạm vi và xác nhận đúng thẩm quyền; không tính tiết từ marker TKB, hệ số cấu hình, tránh đếm hai lần.
- Định mức/quy đổi: một khu vực thiết lập chuyên môn, giá trị do trường cấu hình, lưu và áp dụng theo hiệu lực; không bắt công bố bản nháp riêng cho thiết lập thường ngày; giữ lịch sử tính toán.
- Báo giảng/bảng kê: tự tổng hợp, xuất theo khoảng thời gian, gửi/duyệt/khóa đúng tuyến; giữ snapshot và lịch sử. Không bỏ các phê duyệt nghiệp vụ thực sự.
- Thông báo lưu theo tài khoản, nhắc đúng người và mở trực tiếp tác vụ. AI chưa triển khai trong giai đoạn vận hành lõi.

## Nghiệm thu
P5-057/T56 vẫn mở. Kiểm thử công việc thật bằng giao diện Admin/PHT/TTCM/GV/HT/điều phối và dữ liệu cô lập, desktop/mobile. Không cần UUID/capability, terminal, AI, gán quyền từng nút hoặc nhập lại thông tin đã có. Không kết luận đạt nếu mới có test hoặc mock. Mục tiêu UX đề xuất: tạo GV trong 30 giây, TKB một file và một xác nhận áp dụng; đo thực tế, không báo đạt trước khi đo.

## Nguồn chi tiết khi cần
- [Đặc tả gốc v1.2](docs/specifications/PA-B-VPS-PostgreSQL-v1.2-AI-governance.docx), [addendum v1.3](docs/specifications/PA-B-VPS-PostgreSQL-v1.3-IMPLEMENTATION-ADDENDUM.md).
- [Quyết định vận hành 12/12](docs/requirements/P5-057-INTERNAL-SCHOOL-OPERABILITY-20261212.md), [quyết định 08–12/11 và bổ sung 11–12/12](docs/requirements/P5-057-WS1-PO-ACCOUNTABILITY-SIMPLIFICATION-20261108.md).
- Các công thức, ngoại lệ, thẩm quyền nhạy cảm và hợp đồng chi tiết: đọc đúng mục liên quan theo [bản đồ tài liệu](docs/README.md). Không lấy quy trình kỹ thuật cũ để phủ định luồng thông thường tại đây.
