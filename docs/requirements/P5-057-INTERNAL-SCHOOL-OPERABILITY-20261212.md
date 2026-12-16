# P5-057 / T56 — Cải tổ Báo giảng theo nghiệp vụ nội bộ nhà trường

> **Điểm đọc 16/12/2026:** định hướng nghiệp vụ tiếp tục có hiệu lực, cô đọng tại [PRODUCT.md](../../PRODUCT.md), [DESIGN.md](../../DESIGN.md), [AGENTS.md](../../AGENTS.md). Baseline/nhánh/tiến độ ghi tại thời điểm 12/12 không phải trạng thái hiện tại; xem [CURRENT-PROJECT-STATUS.md](../governance/CURRENT-PROJECT-STATUS.md). Không mở thêm chương trình hoặc bỏ yêu cầu nghiệp vụ.

**Quyết định PO ngày 12/12/2026. Trạng thái: IN_PROGRESS — yêu cầu thiết kế đã chốt, chưa triển khai bản cải tổ.** Baseline khảo sát: `main@9f678ff238d031a50e191f44b30e21fa9f3f976e`, PR #292, CI #991 và tương thích #160 SUCCESS; release này đã được kiểm tra trên VPS, API live/ready HTTP 200. Tài khoản PHT chuyên môn đã ACTIVE, đăng nhập/đổi mật khẩu thành công; có 20 capability hiệu lực. Điều đó không đồng nghĩa với nghiệm thu khả năng sử dụng. PO phản hồi giao diện và nghiệp vụ vẫn quá phức tạp.

## 1. Triết lý bắt buộc, ưu tiên cao nhất

**Báo giảng Đam San là hệ thống quản lý nội bộ của một trường THPT. Yêu cầu cao nhất là đáp ứng đủ, thuận tiện và ổn định các nghiệp vụ thực tế của nhà trường; không xây hệ thống cấp doanh nghiệp.** Ưu tiên đơn giản, thực dụng như Quản lí nội trú. Không lấy số lớp kỹ thuật, số quyền, số tài liệu, quy trình duyệt hay số bài test làm mục tiêu. Người dùng chỉ cần hiểu công việc của họ, không phải kiến trúc phần mềm.

- Một lõi nghiệp vụ, một nguồn dữ liệu, một cơ chế phân quyền, một giao diện chính theo vai trò. Cải tổ trên baseline đang chạy, không rollback/đập bỏ, không thêm V2 song song, không dựng framework/DB/permission engine mới.
- Chỉ áp dụng ràng buộc có lý do nghiệp vụ cụ thể hoặc cần để bảo vệ dữ liệu/quyền. Không mặc định thêm maker-checker, nhiều cấp duyệt, chữ ký, hồ sơ quyết định, thời gian chờ, trạng thái kỹ thuật, bản nháp/công bố hay chứng cứ hành chính cho thao tác thông thường. Không bắt nhập mã UUID, capability, scope, fingerprint, revision, mã nhân sự, email, SĐT nếu không cần nghiệp vụ.
- Người đủ thẩm quyền thao tác nhập/chọn -> Lưu -> kết quả rõ ràng; hiệu lực ngay theo quy định nghiệp vụ hoặc ngày hiệu lực được chọn. Chỉ cần xác nhận riêng với hành động có hậu quả đáng kể (xóa, thay thế dữ liệu, chốt kỳ, phê duyệt thực sự được yêu cầu). Nhập hàng loạt vẫn kiểm tra lỗi, xem trước thay đổi và xác nhận một lần để tránh hỏng dữ liệu.
- Giữ xác thực, đổi mật khẩu lần đầu, kiểm tra thẩm quyền ở backend, không tự cấp quyền nhạy cảm, không tự ý xóa quyền độc lập, kiểm tra trùng/chồng chéo/xung đột lịch có ý nghĩa, audit tự động, lịch sử hiệu lực và số liệu quá khứ. Không đánh đồng đơn giản hóa với bỏ an toàn.
- Nguyên tắc này thay thế yêu cầu cũ trái với nó trong phạm vi vận hành thông thường; không mở B1 cutover, bootstrap nguồn độc lập, AI governance hoặc quyền kỹ thuật mới chỉ vì cải tổ. Các quyết định nhạy cảm ngoài phạm vi, lịch sử dữ liệu và gate phát hành được giữ nguyên. Không biến cơ chế ngoại lệ thành điều kiện bắt buộc của công việc hằng ngày.

## 2. Phân quyền theo vai trò, không cấp quyền từng nút

| Vai trò | Công việc và giới hạn |
|---|---|
| Admin | Tạo/sửa tài khoản, chọn vai trò, kích hoạt/khóa/mở khóa, đặt lại mật khẩu khi cần, nhật ký, trạng thái hệ thống, xử lý ngoại lệ kỹ thuật. Gán/thu hồi HT và PHT theo thực tế; không làm thay nghiệp vụ PHT, không tự bổ nhiệm chính mình. |
| Hiệu trưởng | Xem toàn trường, giám sát, báo cáo/thống kê, phê duyệt theo thẩm quyền đã có; can thiệp ngoại lệ theo D4 hiện hữu. Không bắt buộc HT phê duyệt lại mọi thiết lập của PHT. |
| PHT chuyên môn | Sau khi Admin gán vai trò, có đủ quyền thực hiện toàn bộ thiết lập, phân công và điều hành chuyên môn năm học; không cần Admin cấp thêm từng capability. Chọn giáo viên từ danh sách nhân sự đọc phù hợp; không cần USER_MANAGE/CAPABILITY_GRANT/SYSTEM_ADMIN. Chỉ PHT bổ nhiệm/miễn nhiệm TTCM; mỗi tổ một TTCM. Phân công các nhiệm vụ chuyên môn, kể cả điều phối GDĐP/HĐTN-HN theo phạm vi cần thiết, bằng thao tác nghiệp vụ chuyên biệt thay vì generic grant. Giữ quyền giáo viên nếu có tham gia giảng dạy. |
| PHT khác | Xem/giám sát theo nhiệm vụ được giao, không tự động có quyền thiết lập chuyên môn toàn trường. |
| TTCM | Quản lý công việc tổ và các môn được giao, theo dõi/phân công trong phạm vi đã được phê duyệt, kiểm tra báo cáo theo thẩm quyền hiện có; không được cấp quyền toàn trường hay quyền kỹ thuật. |
| Giáo viên | Lịch dạy, báo giảng, kê khai, theo dõi kết quả, thông báo, hồ sơ; không tiếp xúc màn hình quản trị. |
| Điều phối GDĐP/HĐTN-HN | Nhiệm vụ được PHT phân công theo chương trình/phạm vi; sử dụng các màn hình công việc cần thiết, không cấp quyền tùy ý. |
| Nhân viên | Chỉ các chức năng phù hợp nhiệm vụ thực tế. |

Một HT, một PHT chuyên môn. Tài khoản đã có không phải tạo lại. Admin nhập họ tên, tên đăng nhập, mật khẩu khởi tạo, vai trò (và tham gia giảng dạy nếu phù hợp); quyền và trạng thái ACTIVE tự được thiết lập sau khi lưu thành công. Trường hợp xung đột báo người đang đảm nhiệm và cách xử lý cụ thể, không bắt người dùng hiểu cơ chế nguồn quyền. Không tự động tước quyền độc lập hoặc đổi mật khẩu. Rà soát toàn bộ API/route/read model/command, không chỉ kiểm tra menu, để chứng minh PHT có đủ quyền thao tác end-to-end. Nếu thiếu quyền, bổ sung chính xác nghiệp vụ còn thiếu trong kho quyền hiện tại; không cấp quyền quản trị tài khoản/generic grant để chữa cháy. Tái sử dụng quy trình giao vai trò hiện hữu và audit; kiểm tra cả tài khoản PHT đã có quyền trước phát hành.

## 3. Cấu trúc giao diện chính

Trang chủ theo vai trò, không hiển thị trùng lặp các nhóm công việc. PHT có thanh chọn **Năm học đang làm việc** dùng chung xuyên suốt các màn hình theo năm; ghi nhớ lựa chọn theo tài khoản, kiểm tra năm còn tồn tại/quyền truy cập, mặc định năm hiện hành hợp lệ hoặc yêu cầu chọn nếu không rõ. Không tự tạo/kích hoạt năm học, không ghi nhầm năm; không buộc danh mục cấp trường phụ thuộc một năm học nếu mô hình dữ liệu hiện có dùng chung. Hiển thị năm đang tác động cạnh thao tác lưu/nhập.

### PHT: bốn nhóm công việc nghiệp vụ + công việc cá nhân (nếu giảng dạy)

| Nhóm | Mục/thẻ nghiệp vụ | Nơi tái sử dụng hiện có |
|---|---|---|
| Thiết lập năm học | Năm học, học kỳ, tuần học, lịch năm học, danh sách lớp | /quan-tri/cau-truc-nam-hoc và các trang lich/lop |
| Thiết lập năm học | Tổ chuyên môn, môn học (danh mục dùng chung) | /quan-tri/to-chuyen-mon, /quan-tri/mon-hoc |
| Thiết lập năm học | Định mức tiết dạy theo chức danh, quy đổi/giảm tiết, danh mục kiêm nhiệm, tham số tính toán và mốc áp dụng | /quan-tri/chinh-sach-nghiep-vu (SchoolWorkloadConfiguration), /quan-tri/kiem-nhiem/danh-muc |
| Thiết lập năm học | Khung tiết, thời gian buổi/tiết học | Phần khung tiết của /quan-tri/thoi-khoa-bieu |
| Phân công chuyên môn | Danh sách nhân sự, bổ nhiệm/miễn nhiệm TTCM, phân công tổ/môn | /quan-tri/phan-cong-to, /quan-tri/phan-cong-mon; luồng PHT bổ nhiệm hiện hữu |
| Phân công chuyên môn | Phân công giảng dạy theo lớp/môn, chủ nhiệm, nhiệm vụ kiêm nhiệm, điều phối GDĐP/HĐTN-HN | /quan-tri/phan-cong-giang-day, /quan-tri/phan-cong-chu-nhiem, /quan-tri/kiem-nhiem/phan-cong; rà soát và nối luồng điều phối chuyên biệt |
| Điều hành chuyên môn | Thời khóa biểu: nhập, kiểm tra, áp dụng/phê duyệt theo thẩm quyền; phân công từ TKB theo D6 đã chốt | /quan-tri/thoi-khoa-bieu |
| Điều hành chuyên môn | PPCT, chuyên đề, GDĐP, HĐTN-HN; nhập file, xem lỗi cụ thể, áp dụng | /quan-tri/ppct/nhap, /quan-tri/ppct/ap-dung-chuyen-de, /quan-tri/chuong-trinh-dac-thu |
| Điều hành chuyên môn | Nghỉ dạy, thay đổi lịch, dạy thay, giám sát, dạy bù, xử lý ngoại lệ | /quan-tri/dieu-hanh-chuyen-mon, /quan-tri/lich-day-bu |
| Điều hành chuyên môn | Nạp lịch sử giảng dạy; kiểm tra dữ liệu thiếu/trùng và dẫn đúng nơi xử lý | /quan-tri/lich-su-giang-day; /quan-tri/san-sang-du-lieu tích hợp thành trạng thái/checklist hỗ trợ, không thành một hệ thống song song |
| Báo cáo và thống kê | Theo dõi báo giảng, báo cáo được xem, phê duyệt, thống kê tiết thực tế/định mức, đối chiếu theo thời gian/giáo viên/tổ | /bao-cao-ke-khai/duoc-xem, /phe-duyet-bao-cao, /thong-ke-tiet-day; giữ các màn hình chi tiết hiện hữu |
| Công việc cá nhân | Lịch dạy, báo cáo kê khai của chính PHT khi có giảng dạy | /lich-day, /bao-cao-ke-khai |

Trạng thái dữ liệu sẵn sàng là thông tin hướng dẫn, không thêm thủ tục chặn toàn bộ hệ thống. Các mục khung tiết/TKB dùng chung lõi nhưng có lối vào đúng tác vụ; không sao chép màn hình/engine. Mỗi nhóm mở một workspace có thẻ/tab theo nghiệp vụ, không phải menu 23 mục ngang hàng. Từ trang chủ tới thao tác phổ biến tối đa hai lựa chọn điều hướng (không tính nhập liệu và chọn bản ghi); deep link cũ vẫn hoạt động với quyền hiện hữu. Thông báo, Hồ sơ, Đăng xuất và trạng thái hệ thống tiếp tục ở vị trí chung. Lịch sử nâng cao/cấu hình ngoại lệ ở mục thu gọn, không chiếm màn hình chính.

### Admin, HT, TTCM, GV, điều phối

- Admin: một trang chủ quản trị với Tài khoản (danh sách/tìm kiếm, thêm, gán vai trò, khóa/mở, đặt lại mật khẩu), Nhật ký và Hệ thống; cấp quyền đặc biệt/đối soát dữ liệu đặt ở phần nâng cao, không phải bước mặc định.
- HT: tổng quan toàn trường, báo cáo/thống kê, phê duyệt theo trách nhiệm. Không hiển thị các công cụ thiết lập hoặc quản trị tài khoản nếu không có quyền.
- TTCM: tổ của tôi, phân công/phụ trách môn trong phạm vi được giao, theo dõi và kiểm tra chuyên môn, báo cáo tổ, công việc cá nhân.
- GV: lịch dạy, báo giảng/kê khai, báo cáo của tôi, thông báo. Điều phối: thêm đúng workspace chương trình được giao. Giữ các đường truy cập hợp lệ hiện có và không lộ dữ liệu ngoài phạm vi.
- Desktop và điện thoại: bố cục nhất quán theo DESIGN.md, thẻ chức năng rõ, tìm kiếm/chọn bằng tên, trạng thái tiếng Việt, nút Lưu/Hủy dễ thấy; không tạo theme hoặc component library mới. Không ép người dùng chuyển nhiều trang vì tên kỹ thuật khác nhau.

## 4. Luồng sử dụng chuẩn

1. Admin tạo tài khoản và gán vai trò PHT, PHT đăng nhập/đổi mật khẩu lần đầu. Không cần thêm cấp quyền thủ công, gửi yêu cầu, duyệt hồ sơ bổ nhiệm hoặc thiết lập nguồn kỹ thuật để sử dụng luồng thông thường.
2. PHT chọn năm học -> khai báo lịch, học kỳ, tuần, lớp, khung tiết -> tổ/môn -> định mức và kiêm nhiệm. Cho phép làm từng phần, lưu từng phần và bổ sung khi cần; không ép hoàn thành toàn bộ trước khi mở chức năng không phụ thuộc dữ liệu đó.
3. PHT chọn nhân sự -> bổ nhiệm TTCM -> phân công tổ, môn, lớp, chủ nhiệm, kiêm nhiệm, điều phối chương trình. Thao tác chỉ yêu cầu thông tin cần thiết; ngày hiệu lực mặc định hợp lý, cho phép chỉnh khi nghiệp vụ cần; giữ lịch sử và kiểm tra xung đột thực sự.
4. PHT nhập TKB/PPCT/chuyên đề/GDĐP/HĐTN-HN, xem lỗi và thay đổi cần xác nhận; lưu/áp dụng theo thẩm quyền. Giáo viên xem lịch, kê khai; điều hành thay đổi, dạy thay/dạy bù khi phát sinh. Không đòi phê duyệt lặp lại một việc đã được người có thẩm quyền chốt.
5. PHT/HT/TTCM kiểm tra và phê duyệt theo vai trò; thống kê thực tế/định mức lấy từ cùng nguồn dữ liệu và lịch sử hiệu lực. Điều chỉnh định mức mới không tự sửa kết quả các kỳ trước.

Các thao tác bình thường dùng một đường ghi dữ liệu nghiệp vụ hiện hữu. Không xóa lịch sử hoặc thay đổi công thức để làm giao diện dễ hơn. Khi phải giữ thao tác kỹ thuật cho ngoại lệ, trình bày bằng ngôn ngữ nghiệp vụ và đặt ngoài luồng chính.

## 5. Phạm vi triển khai, một nhiệm vụ liền mạch

- ID: P5-057/T56, nhánh duy nhất `feat/p5-057-internal-school-operability-20261212`. Không phát sinh chương trình mới hoặc các PR nhỏ chia theo từng nút. Dependencies của P5-057 giữ nguyên; P6-050 chưa được mở khóa.
- Trước code: đọc DESIGN.md và UI skill hiện có, lấy chính xác main/branch, rà soát tất cả quyền và API thật (đặc biệt lựa chọn nhân sự, quản lý các tham số, quyền điều phối), các ràng buộc thực sự cản việc. Lập bản đồ trang cũ -> nhóm mới và kiểm thử nghiệp vụ, dùng lại lõi và route; xác định điểm phải sửa backend có bằng chứng, không viết lại theo giả định.
- Thực hiện đồng bộ trang chủ/menu, ngữ cảnh năm học, workspace PHT, Admin và các giao diện còn lại, đơn giản hóa các form thông dụng; sửa thiếu quyền/lookup/luồng nghiệp vụ cụ thể nếu có. Cấu hình định mức và quy đổi linh hoạt, không hardcode giá trị hành chính. Tận dụng lịch sử cũ, không xây thêm engine hoặc schema. Bảo vệ các tài khoản hiện hữu, quyền độc lập và đường API cũ hợp lệ.
- Không tự ý đổi DB/migration, reset dữ liệu, thay đổi thuật toán thống kê, mở cờ cutover/AI, thay đổi CI/CD/hạ tầng/Nội trú. Nếu chứng minh được nghiệp vụ bắt buộc thay schema thì trình PO đúng vấn đề cụ thể; không dùng giả định kiến trúc làm lý do. Không thêm thủ tục xác nhận của PO cho từng chỉnh sửa nhỏ trong phạm vi đã chốt.
- ChatGPT trực tiếp lập trình và chạy kiểm thử. Codex review độc lập read-only, reasoning xhigh, một lượt tổng thể trên candidate đã chạy full test. Sửa tập trung nếu có lỗi thực sự; không theo đuổi đề xuất hiện đại hóa ngoài mục tiêu. Giữ một nhánh/PR, gom commit có ý nghĩa, không dùng CI để dò từng lỗi.

## 6. Nghiệm thu bắt buộc — bằng công việc thật

| Đối tượng | Kịch bản tối thiểu |
|---|---|
| Admin | Tạo GV/PHT, chọn vai trò, đăng nhập lần đầu, đổi mật khẩu, quản lý tài khoản; không phải gán từng quyền; không làm hộ PHT. |
| PHT | Với đúng tài khoản PHT hiện hành và fixture năm học độc lập: tự chọn/tạo năm, lịch/lớp/khung tiết, tổ/môn, lưu định mức/quy đổi/kiêm nhiệm; chọn nhân sự, bổ nhiệm/miễn nhiệm TTCM, phân công tổ/môn/lớp/chủ nhiệm/kiêm nhiệm/điều phối; nhập và áp dụng TKB/PPCT/chuyên đề/GDĐP/HĐTN-HN; nạp lịch sử, xử lý dạy thay/dạy bù/ngoại lệ; kiểm tra/phê duyệt và xem thống kê. Không phụ thuộc Admin, không gõ URL/UUID, không thêm quyền bằng tay. |
| HT, TTCM, GV, điều phối | Hoàn thành luồng nghiệp vụ tương ứng bằng giao diện, đúng phạm vi, không lọt quyền kỹ thuật hoặc dữ liệu tổ/môn khác. |
| Dữ liệu | Đổi năm không ghi nhầm năm; cấu hình mới không phá số liệu lịch sử; tài khoản/quyền hiện hữu được bảo toàn; kiểm tra các xung đột thật, lỗi nhập liệu rõ ràng, không nhân đôi bản ghi/quyền. |
| Trải nghiệm | Desktop và mobile, điều hướng ngắn, thuật ngữ tiếng Việt, không lộ kỹ thuật; người sử dụng thực tế tự thao tác được. |

Chạy đủ lint, typecheck, toàn bộ unit backend/frontend, integration PostgreSQL cô lập, build và Playwright thật với dữ liệu/năm học thử, kiểm tra các route cũ và quyền âm tính; không đổi test để che lỗi. Các trường hợp được thay đổi có chủ đích cập nhật test theo yêu cầu mới, vẫn giữ mức bảo vệ. Đối chiếu với workflow CI hiện hành trước push. Không tác động production để chạy thử; không tuyên bố UAT thật nếu mới dùng fixture hoặc mock. CI xanh, review độc lập, PO có quyền phát hành riêng, kiểm tra SHA + health sau phát hành; PO/PHT nghiệm thu thao tác thực tế trước khi đóng P5-057. **Tiêu chuẩn cuối cùng: đủ dùng, dễ dùng, ổn định; không phải hoàn thành kiến trúc.**

## 7. Quan hệ với quyết định cũ

Bổ sung và mở rộng quyết định PO 11/12 từ tạo tài khoản/giao vai trò/định mức sang toàn bộ giao diện vận hành chuyên môn. Tài liệu này là yêu cầu chức năng ưu tiên của P5-057/T56 cho cải tổ 12/12, không phủ nhận các kết quả kỹ thuật trước đây, không tự đóng task, không kích hoạt quyền hoặc cho phép mutation production. Các yêu cầu cũ về ràng buộc kỹ thuật chỉ giữ nếu chứng minh còn cần bảo vệ nghiệp vụ/an toàn; đưa các chức năng ngoại lệ ra khỏi đường sử dụng chuẩn. Chưa coi 23 mục chức năng đang truy cập được là đã hoàn thành PHT operability.

## 8. Bổ sung sau nghiệm thu giao diện 12/12 — thiết lập đầu năm học

Đợt hoàn thiện tiếp theo đi từ luồng sử dụng của PHT xuống API, không tạo lõi mới. Tạo năm học có tên mặc định; lịch nhanh sinh tuần từ ngày dạy đầu tiên, số tuần từng học kỳ, ngày dạy và khoảng nghỉ do nhà trường chọn. Tuần nghỉ toàn bộ được bỏ qua; tuần nghỉ một phần vẫn tính một tuần; phải kiểm tra dự thảo trước khi lưu. Thay lịch đã áp dụng cần xác nhận. Lớp theo tên chuẩn có thể tạo hàng loạt, tự suy ra khối. Khung tiết cùng giờ có thể tạo cho nhiều ngày trong một lần lưu; giờ HH:mm được tiếp nhận và chuẩn hóa về HH:mm:ss. Tạo danh mục kiêm nhiệm từ tên, tự sinh mã; cấu hình định mức chọn lại đúng danh mục đã tạo. TKB tự ưu tiên mẫu Đam San đã có, chuẩn bị mẫu chuẩn bằng một nút nếu chưa có; không tự chuyển sang mẫu khác khi lựa chọn cũ bị ngừng sử dụng. Các thao tác hàng loạt là nguyên tử, không ghi đè bản ghi hoặc lịch sử.

**Tách vai trò:** tài khoản Admin bootstrap hiện hữu có năm grant nghiệp vụ dư thừa (ACADEMIC_STRUCTURE_MANAGE, SUBJECT_GROUP_MANAGE, SUBJECT_MANAGE, ADDITIONAL_DUTY_CATALOG_MANAGE, ADDITIONAL_DUTY_ASSIGNMENT_MANAGE). PHT hiện hữu có đủ năm quyền tương ứng. Chỉ thu hồi năm grant cũ sau khi nghiệm thu candidate và phát hành theo quy trình; giữ SYSTEM_ADMIN, USER_MANAGE, CAPABILITY_GRANT, AUDIT_VIEW. Không thu hồi quyền theo tên tài khoản hoặc quét hàng loạt. Trước thao tác phải đọc lại đúng các grant hiện hữu, xác nhận không có nguồn vai trò độc lập/coordinate, xác nhận PHT hoạt động và có đủ quyền, backup, ghi audit từng grant, thực hiện trong một giao dịch, kiểm tra lại các quyền còn giữ. Không sửa dữ liệu nghiệp vụ, không thay đổi cơ chế bootstrap/CI hoặc mở đường tự cấp/tự thu hồi quyền chung. Nếu điều kiện không khớp, dừng thao tác dữ liệu và giữ nguyên quyền.

Đợt này dùng nhánh `feat/p5-057-setup-simplification-20261212` từ bản phát hành cc83637; một PR riêng cho toàn bộ nhóm cải tiến, không chia theo từng form. Nghiệm thu bằng tài khoản PHT trên HTTP/API và PostgreSQL cô lập, bắt đầu từ năm học trống; kiểm tra desktop/mobile, hồi quy tích hợp và UI, Codex review độc lập. UAT người sử dụng thật vẫn là điều kiện đóng T56.
