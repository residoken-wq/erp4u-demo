# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Thêm ô nhập và tạo token callback GHTK, Lalamove trong Cài đặt hệ thống, kèm trạng thái cấu hình và URL mẫu. (#210)
- Thêm hàm xác định ngày nghiệp vụ theo giờ Việt Nam để chuẩn bị chuẩn hóa báo cáo. Hành vi hiện tại giữ nguyên. (#268)
- Thêm trang **Việc cần xử lý** (`/sales/inbox`) cho nhân viên bán hàng với 4 hàng đợi (lead cần chăm sóc, báo giá đang mở, đơn quá hạn giao, đơn lỗi sau khi tạo) và chuyển phạm vi "Của tôi / Cả nhóm". (#589)
- Thêm chế độ xem **Bảng** theo 6 giai đoạn trên danh sách lead CRM, hỗ trợ kéo thả để đổi giai đoạn. (#604)
- Thêm trang chi tiết đơn hàng đầy đủ (`/orders/:id`) với đường dẫn chia sẻ được, giữ ngăn kéo hiện có để xem nhanh. (#607)
- Thêm trang soạn báo giá đầy đủ (`/quotes/new`, `/quotes/:id`) với bố cục hai cột, so sánh khác biệt giữa các phiên bản, cảnh báo khi có thay đổi chưa lưu và tách riêng thao tác yêu cầu đặt cọc với đã thu cọc trên đơn hàng. (#626)

### Changed
- Ngưng đồng bộ tự động từ upstream; repo phát triển độc lập.
- TikTok Inbox và Bình luận TikTok sử dụng gói Marketing. (#212)
- Knowledge Hub cập nhật hướng dẫn theo phiên bản, cách xử lý khi thiếu quyền, thao tác thiết kế cho nhóm Sản xuất và điều kiện sử dụng tính năng trả phí. Thêm bài kích hoạt tài khoản (GS-002) và xử lý lỗi gửi thử Zalo ZNS, xem nhật ký (FAQ-036). (#208) (#211) (#213) (#216) (#217)
- Danh sách tồn kho tải nhanh hơn khi có nhiều dòng tồn kho bán thành phẩm. (#277)
- Danh sách dự án thêm ô tìm kiếm theo tên/người quản lý và lối tắt "Tất cả / Trễ hạn / Sắp đến hạn (7 ngày)" kèm số lượng. (#576)
- Trang Công việc chung gọn thanh công cụ một dòng, gộp cột Chi phí, đổi nhãn "Hạn chót" và tô đỏ khi quá hạn; tối ưu tải đồng hồ đang chạy một lần cho cả bảng ở tab Công việc dự án. (#577) (#579)
- Hoàn thiện Kanban công việc (cột co giãn đủ 4 cột ở 1280px), tách riêng chế độ xem Danh sách/Kanban giữa dự án và Công việc chung, tăng tương phản nhãn "Đang làm". (#580)
- Danh sách đơn hàng gộp 11 tab thành 5 nhóm trạng thái, thêm lọc trạng thái chi tiết và nguồn, chọn cột hiển thị, và tự giữ bộ lọc khi quay lại trong cùng phiên. (#581) (#590)
- Danh sách báo giá trong CRM gom thao tác dòng vào nút chính kèm menu "…", bổ sung chọn cột hiển thị và các chế độ xem báo giá. (#592)
- Tách **Ghi chú nội bộ** (CSDL: migration `1796028820000-SalesOrderInternalNote` thêm cột `sales_orders.internal_note`) khỏi **Ghi chú gửi khách** trên đơn bán; nút "Hoàn tất đơn hàng" bỏ màu đỏ và thêm hộp xác nhận số tiền đã thu/còn phải thu. (#584)
- Chi tiết đơn bán gom tab không đánh số, thêm dải tóm tắt tiền và tiến độ giao cố định, chỉ hiện thanh lưu ở tab sửa được; phân biệt phiếu thanh toán nháp/đã ghi sổ và hiển thị rõ số lượng đặt/đã giao/còn lại/có sẵn theo kho. (#591) (#597)
- Bảng giá hiển thị bậc giá tăng dần kèm khối **Thử giá**; Khuyến mãi thêm phạm vi khách hàng/sản phẩm, ô **Ví dụ áp dụng** và cảnh báo chương trình trùng lịch. (#583)
- Chuẩn hóa định nghĩa KPI **Tỷ lệ chuyển đổi** (lead có đơn / tổng lead trong kỳ) ở CRM và Chiến lược bán hàng; so sánh kỳ trước hiển thị "Mới", "Chưa đặt" hoặc "—" thay vì 0%. (#585)
- Nhập Excel đơn hàng thêm bước xem trước, cảnh báo dòng trùng/đơn đã tồn tại/SKU chưa có trong danh mục, báo lỗi theo đúng số dòng và không tạo đơn khi có dòng lỗi; hỗ trợ tải danh sách lỗi CSV. (#586)
- Portal báo giá cho khách ưu tiên hiển thị di động, sửa lấy đúng tên sản phẩm, thêm tóm tắt tiền, hộp xác nhận và biên nhận sau khi duyệt/từ chối. (#587)
- Bảng điều hành BOD gọn 6 thẻ KPI kèm tooltip định nghĩa, số tiền đầy đủ khi rê chuột, xu hướng 12 tháng và gợi ý việc kế tiếp cho lead giá trị cao; BOD Follow Up thêm 5 chế độ xem, người phụ trách, hạn và vướng mắc. (#594) (#595)
- Trình soạn hợp đồng hiển thị trạng thái thật (Chưa có hợp đồng / Bản nháp / Version N), chặn bấm lưu hai lần, xác nhận khi đổi mẫu có nội dung hoặc khi bật cho khách xem trên Portal. (#596)
- Tab Giao hàng của đơn bán chỉ tải tồn theo kho cho các sản phẩm trong đơn và bỏ cụm nút lặp ở đầu bảng lịch sử. (#606)
- Knowledge Hub bổ sung hướng dẫn tìm và lọc công việc trong dự án (PJT-015) và trang Việc cần xử lý (SAL-028). (#578) (#589)

### Fixed
- Kiểm tra quyền chặt hơn khi xem hoặc thao tác trong Kho, Dự án và Mua hàng. (#209)
- Kiểm tra gói và quyền chặt hơn khi sử dụng các tính năng AI, Thiết kế và Zalo ZNS. (#212) (#214)
- Gọi đúng API khi lưu bán thành phẩm cho đơn mua gia công và khi tải giá vốn trên Bảng giá. (#218)
- Yêu cầu quyền `SYSTEM:view` khi truy cập `/system/rbac` để khớp với menu và API. (#225)
- Giữ đơn giá vật tư mặc định khi cơ sở dữ liệu chưa có vật tư và BOM. (#239)
- Copilot, bản nháp AI, quét chứng từ và Gợi ý AI trong CRM hiển thị thông báo theo mã lỗi khi thiếu gói, AI chưa được cấu hình hoặc thiếu khóa API, hay hết hạn mức AI, OCR hoặc giọng nói. (#251)
- Sản xuất và Kế hoạch hiển thị cảnh báo khi thiếu gói để phân biệt với danh sách thực sự rỗng. (#253)
- Dashboard sản xuất, Tài chính, Nhà cung cấp và Theo dõi đơn bán hiển thị “—” kèm lý do khi thiếu gói hoặc quyền, thay vì số 0 hoặc bảng trống. (#256)
- Khoá nút trong lúc gửi để tránh ghi trùng ở thanh toán đơn bán, đơn mua, POS, phiếu thu chi và xác nhận nhập/xuất kho. Hộp xác nhận nêu mã chứng từ và số tiền. POS giữ cùng mã yêu cầu khi thử lại một lần chốt giỏ. (#259)
- Biểu đồ Gantt trong Kế hoạch tải được dữ liệu đơn hàng liên kết. (#267)
- Đơn giá trên đơn mua cho phép tối đa 2 chữ số thập phân. Lương cơ bản và phí POS chỉ nhận số nguyên không âm. Số tiền trên nháp đơn mua hiển thị theo định dạng Việt Nam. (#269)
- Hộp xác nhận xóa nêu loại đối tượng, mã hoặc tên và cảnh báo thao tác không thể hoàn tác. Nút xóa phiếu nhập hiển thị đúng nhãn “Xóa”. Bình luận đã xóa trên đơn bán không xuất hiện lại. (#273)
- Khi nhập Excel, hộp thoại hiển thị cảnh báo và kết quả nhập đơn bán đếm theo số đơn. Khi nhập CSV tồn đầu kỳ, thông báo lỗi chỉ đúng số dòng trong tệp gốc. (#279)
- Nút xác nhận xuất kho NPL, lưu phiếu xuất và đẩy đơn GHTK hiển thị trạng thái đang xử lý và không gửi hai lần khi bấm liên tiếp. (#289)
- Nhắc hạn công việc không gửi thông báo trùng. (#300)
- Mở CSV kiểm kê bằng bảng tính không làm dữ liệu bị hiểu thành công thức. Tệp CSV nhập tồn đầu kỳ hoặc kiểm kê được giới hạn ở 5 MB và 5.000 dòng. (#301)
- Ở chế độ ghi nhận (SHADOW), truy cập chức năng nội bộ vẫn phải đăng nhập. (#298)
- Thông báo và nhật ký hệ thống không còn emoji trang trí. (#312)
- Đọc số tiền bằng chữ hiển thị đúng với số có hàng trăm bằng 0, số âm và từ nghìn tỷ trở lên; tách địa chỉ nhận diện các dạng viết tắt P., X., TT. (#315)
- Đặt lại trạng thái chỉnh sửa phiếu lương khi tạo mới hoặc hủy thao tác. (#333)
- Sửa lỗi lưu Giá Gia Công ở trang Nhà Gia Công: hỏi xác nhận trước khi gắn xưởng hoặc thêm công đoạn còn thiếu vào quy trình sản phẩm, đồng thời báo rõ khi công đoạn đang giao cho xưởng khác. (#582)
- Thống nhất nhãn trạng thái đơn bán (như `SO_PENDING` → "Mới") đồng bộ giữa danh sách đơn, báo cáo và các màn hình liên quan. (#593)
- Bảng "Top khách hàng" trên BOD giải mã số điện thoại thay vì hiển thị chuỗi mã hóa. (#598)
- API đổi trạng thái chiến dịch và workflow Marketing trả lỗi 400 với thông báo tiếng Việt khi nhận trạng thái không hợp lệ thay vì lỗi 500. (#599)
- Sửa lỗi khách duyệt/từ chối đơn thiết kế trên Portal: ghi đúng trạng thái `CUSTOMER_APPROVED` / `DESIGNING`, chặn gửi trùng khi đã xử lý và không lộ ghi chú nội bộ. (#600)
- Nút Copilot nổi không còn che nội dung cuối trang; Việt hóa các nhãn trên trang Bảng giá. (#601)
- Bỏ chữ "N/A" khi thiếu dữ liệu ở Top sản phẩm, tỷ lệ chuyển đổi và người phụ trách lead trên bảng điều hành BOD. (#602)
- Đếm đúng báo giá đang mở (kể cả đơn mang mã `SO-`) ở CRM và trang Việc cần xử lý; đổi nhãn sang tiếng Việt ("không tương tác N ngày"). (#605)
- Trình soạn hợp đồng chỉ hỏi xác nhận hiển thị trên Portal ở lần lưu đầu, giải thích rõ bản nháp chưa hiện với khách, hiển thị nhãn phiên bản đơn rõ nghĩa hơn và giữ trống ngày ký đã xóa khi mở lại. (#609)
- Lưu quy trình công đoạn sản phẩm trong một giao dịch trọn vẹn, không làm mất quy trình cũ nếu xảy ra lỗi giữa chừng. (#610)
- Danh sách báo giá "Đã chốt" bao gồm cả các đơn ở trạng thái Sản xuất xong; thông báo khi thiếu quyền luôn hiển thị câu mặc định rõ ràng. (#618)
- Nhập đơn hàng từ Excel gom nhóm theo đúng ngày giờ Việt Nam, tránh gộp nhầm đơn cuối ngày và đầu ngày hôm sau. (#619)
- BOD Follow Up lọc năm, hiển thị ngày và xuất Excel theo đúng ngày giờ Việt Nam, tránh sai lệch với các đơn tạo vào đầu ngày mới. (#622)
- Sinh tiền tố mã đơn bán, báo giá, khách hàng, phiếu trả hàng và đề nghị điều chỉnh kho theo ngày giờ Việt Nam, tránh lệch tháng hoặc ngày vào khung giờ đầu ngày (00:00–06:59). (#625)
- Ngăn phản hồi chậm từ đơn hàng, hợp đồng hoặc khách hàng trước ghi đè lên mục vừa chuyển sang (trình soạn hợp đồng, bảng lead và ghi chú chăm sóc CRM), đồng thời đồng bộ hiển thị trạng thái hợp đồng của đơn cũ với Portal. (#628)
- Sửa lỗi nhiều bộ phận cùng cập nhật BOD Follow Up trên một đơn bị ghi đè dữ liệu của nhau; chỉ lưu các trường đã thay đổi và gộp an toàn theo từng lần cập nhật. (#630)
- Chi tiết đơn không hiển thị nhầm dữ liệu khi chuyển nhanh giữa các đơn; tải lại lỗi thì giữ nguyên dữ liệu đang xem, báo rõ khi danh mục sản phẩm chưa tải được và cho thử lại. (#632)
- Chi tiết đơn chỉ gửi lại danh sách dòng hàng khi thực sự thay đổi, giữ phí vận chuyển trong dải tóm tắt tiền khi xóa hết dòng và hỏi xác nhận trước khi rời trang khi đang sửa. (#634)
- Hộp "Cho khách xem" của hợp đồng giải thích đúng quy tắc bản nháp/bản phát hành (khách vẫn xem bản hiện tại cho tới khi phát hành bản mới), lịch sử phiên bản tải lại sau khi lưu, nút POS nổi không chồng lên nút Copilot. (#631)
- Danh sách đơn hàng, khách hàng, trang Việc cần xử lý và BOD Follow Up không để kết quả tải cũ (đổi bộ lọc hoặc làm mới khi mạng chậm) ghi đè danh sách mới. (#641, #645, #646, #647)
- Trình soạn hợp đồng giữ nguyên nội dung đang gõ trong lúc lưu; khi tải lại đơn sau lưu thất bại hoặc quá 15 giây chỉ cảnh báo "đã lưu nhưng chưa tải lại" thay vì báo lỗi lưu, nút lưu không bị kẹt. (#643)
- Tab Giao hàng báo rõ khi không tải được lịch sử giao hàng (kèm nút Thử lại); chi tiết đơn báo khi chưa tải được trạng thái gửi ZNS mới nhất. (#648)

### Security
- Link báo giá công khai (`/public/portal/quote/:uuid`) loại bỏ trường giá vốn dự kiến (`expected_cost_snapshot`) và các trường giá vốn khỏi phản hồi JSON. (#588)
- Portal báo giá không trả nội dung và biến hợp đồng trong phản hồi khi hợp đồng đang ở bản nháp hoặc đã tắt "Cho khách xem". (#613)
- Nhập Excel đơn bán kiểm tra khách hàng và đơn trùng theo đúng phạm vi người phụ trách, không làm lộ thông tin khách hay đơn của nhân viên khác và tự động ghi nhận người thao tác khi tạo đơn. (#614)
- Giới hạn tần suất truy cập các trang tra cứu công khai trên portal báo giá, khách hàng, mua hàng và nhà cung cấp để tránh quá tải yêu cầu. (#615)
- Portal nhà cung cấp chỉ trả về các trường thông tin sản phẩm và vật tư cần thiết để hiển thị. (#617)

### Kiểm thử và CI
- CI kiểm tra lời gọi API frontend khớp với route backend. Bổ sung kiểm thử chuỗi nghiệp vụ qua nhiều nhóm quyền khi bật ENFORCE, gồm kiểm tra quyền ghi dữ liệu. (#219) (#223) (#224)
- CI kiểm tra liên kết nội bộ trong Knowledge Hub khớp với các đường dẫn frontend. (#232)
- Cô lập lịch chạy nền trong kiểm thử tích hợp tenant, hoàn thiện ma trận kiểm thử gói và quyền trên giao diện, bổ sung kiểm thử đơn vị cho mua hàng, bán hàng, kế hoạch, tồn kho và tài chính. (#234) (#235) (#237) (#238) (#240)
- Kiểm thử thông báo lỗi 402 khi chuyển giọng nói thành văn bản và bổ sung kiểm thử đơn vị cho tài chính, kho, trả hàng mua, sản xuất, QC, công việc, phân tích và marketing. (#249) (#250) (#252)
- Bổ sung kiểm thử đơn vị cho danh mục, quy trình công đoạn, dự án và nhân sự. (#258)
- Bổ sung kiểm thử đơn vị cho thông báo, GHTK, Lalamove, khách hàng, Gantt, API agent, vật tư, mua hàng, nhật ký truy cập và dữ liệu khởi tạo RBAC, hệ thống và thảo luận. (#265) (#266) (#270)
- Bổ sung kiểm thử đơn vị cho hành vi xóa, trừ tồn, giữ chỗ và cách tính tiền. (#274) (#275) (#278)
- Bổ sung kiểm thử đơn vị cho lọc ngày và xử lý kỳ kế toán, chuyển trạng thái chứng từ, số tổng hợp tài chính, sản phẩm, kế hoạch/PFO, nhà cung cấp, nhân sự, thông báo, email và tài khoản quỹ. (#280) (#285) (#287) (#288) (#290) (#291)
- Bổ sung kiểm thử đơn vị cho cách lập hóa đơn VAT, lưu tệp cục bộ, trả hàng bán, tra cứu, tồn kho, phiếu kho, giới hạn tần suất và kho. (#293) (#294) (#296)
- Bổ sung kiểm thử đơn vị cho trả hàng mua, sản xuất, cấu hình tenant, người dùng, dữ liệu khởi tạo câu hỏi đánh giá nhân sự, ngữ cảnh người dùng, khách hàng và kỳ kế toán. (#299) (#302)
- Bổ sung kiểm thử đơn vị cho mã hóa, khởi tạo dữ liệu tenant, thảo luận, kho hàng mẫu, mức sử dụng, chế độ demo, thông báo, API agent, hệ thống, công việc và các hàm tiện ích frontend. (#308) (#310) (#311) (#313) (#316)
- Bổ sung kiểm thử đơn vị cho khách hàng và đơn vị vận chuyển. (#341)

### Tài liệu
- Ghi rõ quyền thực tế của các nhóm sau khi chạy seed RBAC. (#233)
- Thêm hướng dẫn kiểm thử và các bước kiểm tra trong CI. (#242)
- Knowledge Hub sửa đường dẫn tới Gợi ý AI, ghi rõ trang Thiết kế bị khoá khi thiếu gói và cách dùng Copilot, micro theo giao diện hiện tại. (#244)
- Đồng bộ tài liệu sẵn sàng ENFORCE và danh mục route theo quyền với mã nguồn hiện tại. (#245)
- Knowledge Hub cập nhật AI-015, FAQ-004 và FAQ-040 để phân biệt lỗi thiếu gói, thiếu cấu hình và hết hạn mức. (#254)
- Knowledge Hub giải thích dấu “—” và cảnh báo không khả dụng ở Tài chính, Sản xuất, Bán hàng và FAQ. (#257)
- Knowledge Hub đồng bộ bài hướng dẫn theo giao diện mới: tab chi tiết đơn gộp nhóm không đánh số, nhãn trạng thái đơn thống nhất và vị trí nút thao tác giữ kho, tạo phiếu xuất, thanh toán. (#629)

### Lưu ý nâng cấp
- Trong Cài đặt hệ thống → Vận Chuyển (GHTK & Lalamove), đặt token riêng cho từng hãng đang dùng và cập nhật URL callback trên cổng hãng. Để trống ô token khi lưu nếu muốn giữ token hiện tại. (#210)
- Các nút premium có thể bị mờ khi thiếu gói hoặc quyền tương ứng. Quản trị viên có thể kiểm tra gói đang bật và quyền của nhóm người dùng. (#212) (#214)
- Nhóm Sản xuất cần bật gói Thiết kế và có quyền xem, tạo, sửa hoặc xóa tương ứng trên Sản xuất (PRODUCTION) hoặc Sản phẩm (PRODUCT) để thao tác với đơn thiết kế, logo và mẫu in. (#213)

## [0.28.1] - 2026-12-07

### Changed
- Bỏ emoji trong nội dung trợ giúp và đồng bộ nhãn được trích với giao diện hiện tại. (#204)
- Bỏ các tiêu đề và nhãn mang nghĩa trường học trên giao diện: Dashboard BOD đổi thành "Bảng điều hành kinh doanh", nhãn "Trường"/"Tên trường" ở Thiết kế và hộp chat đổi thành "Đơn vị"/"Tên đơn vị". Dữ liệu đã lưu không đổi. (#205)
- Mẫu thông báo giao hàng mặc định bỏ emoji và xưng hô trung tính ("Quý khách", "Anh/Chị"); báo giá in và phiếu đề nghị thanh toán bỏ emoji. (#206)

### Fixed
- Kịch bản dữ liệu mẫu khóa kỳ (S08) dừng trước khi ghi dữ liệu khi tenant còn kỳ trước đang mở, kèm danh sách kỳ còn mở. (#203)

### Lưu ý nâng cấp
- Mẫu thông báo giao hàng tenant đã lưu giữ nguyên. Muốn dùng mẫu mới, vào Cài đặt hệ thống → Mẫu thông báo giao hàng → Khôi phục 4 mẫu chuẩn; thao tác thay toàn bộ danh sách mẫu đã lưu. (#206)

## [0.28.0] - 2026-12-06

### Added
- Thêm lệnh `demo:seed-scenarios` tạo 10 kịch bản dữ liệu mẫu xuyên suốt cho tenant demo qua service nghiệp vụ thật: bán hàng và thu tiền, giao nhiều đợt, sản xuất nội bộ có QC, gia công ngoài, mua nguyên phụ liệu từ phiếu nhập nháp, trả hàng khách, trả nhà cung cấp, khóa kỳ, nhân sự, dự án, thảo luận, ghi chú BOD và hàng mẫu. Dữ liệu là dữ liệu Test, có chế độ xem trước, chạy lại được và chỉ chạy trên schema demo. Kịch bản khóa kỳ chỉ chạy khi được gọi riêng. (#194) (#195) (#196) (#198)

### Changed
- Giảm emoji trang trí trên giao diện; các tín hiệu trạng thái, cảnh báo và thao tác dùng bộ icon thống nhất. Nội dung gửi khách, bản in và định dạng ghi chú đơn website giữ nguyên. (#199) (#200) (#201)

### Fixed
- Chi tiết kỳ kế toán liệt kê đầy đủ tài khoản quỹ, và bước đối chiếu số kiểm quỹ khi khóa kỳ hoạt động đúng thiết kế. (#197)

### Lưu ý nâng cấp
- Sau khi nâng cấp, khóa kỳ yêu cầu nhập số kiểm thực tế cho từng tài khoản quỹ có phát sinh. Kỳ đã khóa giữ nguyên số liệu. (#197)

## [0.27.0] - 2026-12-05

### Added
- Bổ sung API tra cứu tối giản cho đơn bán, nhóm người dùng, đơn mua, công đoạn và lệnh sản xuất (PFO), chỉ trả mã, tên và trạng thái. (#190)

### Changed
- Người có quyền cập nhật đơn mua có thể lập phiếu nhập kho nháp từ PO đã xác nhận, đã đặt hàng hoặc đã giao một phần. Kho vẫn xác nhận nhập theo quyền kho. (#188)
- Khi thiếu quyền xem module liên quan, các màn hình dùng danh sách tra cứu tối giản: đơn bán ở Kho hàng mẫu, nhóm ở Bảng giá và Thảo luận, công đoạn ở Nhà gia công và Sản phẩm, tham chiếu PO ở Kho, Nhà cung cấp và Thiết kế, mã và trạng thái PFO ở BOD Follow Up. Giá, dòng hàng và chi tiết chứng từ vẫn ẩn. (#191) (#192)

### Fixed
- Khi mở trang đăng nhập từ cổng thông tin khách hàng hoặc còn phiên đã hết hạn, ứng dụng không còn khôi phục phiên cũ trong lúc chuyển trang. (#189)

### Security
- Thêm xác thực callback GHTK và Lalamove bằng token theo tenant. (#186)
- Thêm phân quyền scope cho API key đọc đơn hàng, tồn kho, nhu cầu vật tư MRP và khách hàng qua Agent API. (#187)

### Lưu ý nâng cấp
- Đặt token webhook cho từng tenant dùng GHTK/Lalamove và cập nhật URL callback trên cổng hãng; nếu không, callback bị từ chối. (#186)
- API key thiếu scope phù hợp nhận HTTP 403. Key có `full_access` tiếp tục hoạt động như trước. (#187)

## [0.26.0] - 2026-12-05

### Added
- Thêm công cụ chuẩn bị tài khoản và dữ liệu giả lập cho tenant demo RBAC ENFORCE, có chế độ xem trước và có thể chạy lại. (#102)
- Thêm công cụ đối soát chỉ đọc để tìm phiếu giao đã xuất nhưng thiếu bút toán trừ tồn, kể cả xuất thiếu một phần và sản phẩm combo. (#110)
- Quản trị viên có thể bật hoặc tắt giọng nói và OCR cho doanh nghiệp. Khi tính năng được bật, người dùng được hỏi ý kiến trước lần sử dụng đầu tiên. Khi tắt OCR, người dùng vẫn có thể tải tệp XML để đọc cục bộ. (#113)
- Bổ sung quy trình trả hàng khách và trả nhà cung cấp: lập phiếu trả theo nguồn xuất (kể cả combo), nhập/xuất kho hoàn trả, quyết toán hoàn tiền hoặc ghi có/cấn trừ công nợ, tự động đảo giá vốn và cập nhật VAT. (#116) (#157)
- Bổ sung danh mục kho (bảo vệ kho hệ thống), phiếu tồn đầu kỳ (nhập lưới hoặc CSV, xem trước đối chiếu), phiếu kiểm kê kho, tạo lệnh sản xuất và ghi nhận tiêu hao nguyên phụ liệu thực tế khi hoàn tất lệnh sản xuất. (#134)
- Bổ sung kiểm tra chất lượng (QC) đầu mẫu và giữa công đoạn trên lệnh sản xuất, cùng thao tác xác nhận đơn bán đang chờ. (#135)
- Bổ sung nhập chỉ tiêu bán hàng theo nhân viên và tháng/năm, danh sách hoàn tác giữ hàng (booking) trên màn hình kế hoạch và checklist “Bắt đầu” hỗ trợ triển khai. (#128)
- Bổ sung sổ quỹ theo tài khoản (tiền mặt, ngân hàng), cấn trừ số dư khách hàng, đối chiếu và khóa kỳ kế toán. (#142)
- Hỗ trợ người dùng tự yêu cầu đặt lại mật khẩu qua email từ màn hình đăng nhập. (#132)

### Changed
- Khi bật RBAC ENFORCE, Kế toán có quyền xem dữ liệu bán hàng và checklist. Chỉ người có quyền sửa đơn bán mới được tạo, đồng bộ, thêm hoặc đánh dấu mục checklist. Người có quyền cập nhật tài chính có thể đồng bộ trạng thái hóa đơn VAT. Giao diện chỉ cung cấp các thao tác ghi nghiệp vụ khi người dùng có quyền tương ứng. (#99) (#101) (#105)
- Chỉ bộ phận Kho có thể chuyển phiếu giao sang đã xuất bằng thao tác xác nhận xuất kho. Sau khi xác nhận, hệ thống tự cập nhật đơn bán thành giao một phần hoặc đã giao theo tổng số lượng đã xuất. Hãng vận chuyển cập nhật các bước giao tiếp theo sau khi Kho xác nhận. (#106) (#108)
- Giao dịch tài chính gắn với đơn bán hoặc đơn mua đã hủy bị chặn khi sửa, xóa hoặc duyệt. Với giao dịch đã hạch toán hoặc gắn với đơn đã hoàn thành, người dùng chỉ có thể cập nhật ghi chú và tệp đính kèm. Thay đổi số liệu cần bút toán điều chỉnh. (#105)
- Kho chỉ xác nhận phiếu nhập gắn với đơn mua đã xác nhận, đã đặt hàng hoặc đã giao một phần. Thao tác trên phiếu xuất nguyên phụ liệu phụ thuộc trạng thái lệnh sản xuất và đơn mua. Nếu cần hoàn trả nguyên phụ liệu sau khi phiếu xuất đã xác nhận, lập phiếu nhập hoàn trả. (#106)
- Với đơn bán đã hủy, thao tác vận chuyển giới hạn ở hủy vận đơn và đồng bộ trạng thái. Với đơn đã giao một phần, đã giao hoặc hoàn thành, người dùng vẫn có thể tra cứu vận đơn và lập hoặc cập nhật phiếu chi cước nháp. (#107)
- Nhân sự khóa phiếu lương đã trả và các thao tác sửa, xóa hoặc duyệt chấm công và đơn nghỉ của nhân viên trong kỳ lương tương ứng. Đơn nghỉ đã duyệt hoặc từ chối được giữ nguyên trạng thái. Hệ thống chỉ nhận đánh giá nhân viên trong đợt đang hoạt động và mỗi đánh giá chỉ được nộp một lần. (#107)
- Trong tuyển dụng và đánh giá 360, AI chỉ đưa ra gợi ý. HR xác nhận điểm tuyển dụng chính thức trên thang 0–10. Email kết quả sử dụng điểm do HR xác nhận. (#111)
- Đơn bán đã hoàn thành vẫn cho phép tạo và duyệt phiếu thu mới để thu công nợ sau giao; đơn bán đã hủy tự động hủy các phiếu nháp liên quan và không cho lập phiếu thu; POS chỉ bán phần tồn kho chưa giữ chỗ; lệnh sản xuất không chuyển giai đoạn khi còn phiếu xuất nguyên phụ liệu nháp. (#126)
- Chặn đổi nhà cung cấp gia công khi đơn mua đã có phiếu xuất nguyên phụ liệu được xác nhận, đồng thời đồng bộ cách tính lượng còn mở giữa kế hoạch và xuất kho. (#151)
- Nhập dữ liệu từ Excel chỉ nhận tệp .xlsx (Excel 2007 trở lên), tối đa 10MB và 5.000 dòng dữ liệu. Tệp .xls cần mở bằng Excel và lưu lại thành .xlsx trước khi tải lên. (#43)

### Fixed
- Checklist ghi nhận người hoàn thành theo tài khoản đăng nhập và kiểm tra tính hợp lệ của mục trong đơn đang thao tác. (#100)
- Tra cứu Lalamove dùng đúng mã vận đơn gắn với phiếu giao. Khi liên kết phiếu xuất với đơn mua, danh sách chọn lọc theo nhà cung cấp và hệ thống kiểm tra tính phù hợp của chứng từ. (#103) (#104)
- Kho và kế hoạch ghi nhận đầy đủ các phiếu giao đã xuất, kể cả phiếu Lalamove đã hoàn tất. (#108)
- Sửa chuyển hướng đường dẫn cũ, mục lục, điều hướng bàn phím và bố cục di động cho Knowledge Hub. (#119)
- Khắc phục các lỗi tính toán và đồng bộ dữ liệu khi duyệt/hoàn tác giữ chỗ, xuất kho, thanh toán POS, xóa phiếu chi đơn mua gộp và hiển thị nhãn thanh toán trên cổng thông tin khách hàng. (#148) (#151) (#153)

### Security
- Củng cố kiểm tra quyền ghi theo vai trò, kiểm tra dữ liệu đầu vào và giới hạn thao tác trong phạm vi chứng từ liên quan.
- Thu hồi phiên đăng nhập ngay khi người dùng đổi hoặc đặt lại mật khẩu; tăng cường kiểm tra quyền truy cập tài liệu hướng dẫn và khóa dữ liệu đồng thời trong các thao tác kho, bán hàng và tài chính. (#118) (#132) (#148) (#151) (#153)
- Bổ sung quét bí mật (secret scan) và kiểm tra lỗ hổng thư viện trong CI; cập nhật các thư viện phụ thuộc để không còn lỗ hổng mức cao trong môi trường chạy, gồm thay thư viện đọc Excel và nâng bcrypt lên 6. Mật khẩu đã lưu tiếp tục dùng được, không cần đặt lại. (#39) (#43) (#182)

### Docs
- Cập nhật Knowledge Hub, câu hỏi thường gặp và kịch bản demo ENFORCE theo quy tắc trạng thái chứng từ và luồng xác nhận xuất kho. (#109)
- Cập nhật hướng dẫn tuyển dụng, đánh giá 360 và quyền riêng tư khi dùng AI, gồm điều kiện bật tính năng và đồng ý cho giọng nói và OCR. (#112)
- Ghi lại 14 quyết định về quyền trong tài liệu chuẩn bị bật RBAC ENFORCE. (#114)
- Cập nhật Knowledge Hub theo các quy tắc trạng thái, trả hàng và các gói tính năng P0 mới, đồng thời làm mới dữ liệu kiểm tra tài liệu. (#117) (#121) (#122) (#123) (#130) (#152) (#154) (#155) (#156)

### Maintenance
- Làm ổn định các bài kiểm thử dễ chập chờn và cấu hình Dependabot hoãn các bản nâng cấp lớn tới sau go-live; cập nhật nhóm thư viện frontend bản nhỏ. (#178) (#179) (#181)

### Lưu ý nâng cấp
- Kinh doanh không còn tự đặt phiếu giao thành “đã giao”. Kho xác nhận xuất và hệ thống cập nhật trạng thái đơn bán. Phiếu đã xuất không thể xóa hoặc sửa dòng hàng. Khi hàng quay về, lập phiếu trả hàng. (#106) (#108)
- Với giao dịch đã hạch toán, chỉ cập nhật ghi chú và tệp đính kèm. Nếu cần thay đổi số liệu, lập bút toán điều chỉnh. (#105)
- HR cần xác nhận điểm chính thức trước khi dùng kết quả tuyển dụng. (#111)
- Tích hợp cần gọi `POST /sales/:id/vat-invoice-status/sync` để đồng bộ và lưu trạng thái hóa đơn VAT, và `POST /products/calculate-cost/:sku` để tính và lưu giá vốn. Các lệnh `GET` tương ứng chỉ đọc trạng thái hoặc tính giá vốn tại thời điểm gọi. (#105)
- Chạy `npm run demo:seed-enforce` để chuẩn bị dữ liệu demo và `npm run kh:validate` để kiểm tra nội dung Knowledge Hub. (#102) (#109) (#112)
- Sau khi nâng cấp, nên chạy `npm run recon:delivery-stock -- --tenant <schema|id>` để đối soát tồn kho với các phiếu giao cũ. Dùng kết quả để xác định các trường hợp cần điều chỉnh. (#110)
- Tệp mẫu nhập liệu dạng .xls cần chuyển sang .xlsx. Bản cài đặt từ mã nguồn cần chạy lại `npm ci` để biên dịch bcrypt 6. (#43) (#182)

## [0.25.0] - 2026-12-01

### Added
- Tra cứu Knowledge Hub bằng đường dẫn riêng cho từng bài, tìm kiếm tiếng Việt không dấu và lọc theo gói hoặc quyền. (#47)
- Mở bài hướng dẫn liên quan ngay từ màn hình đang sử dụng. Bộ hướng dẫn bao phủ 54 màn hình. (#57) (#74)
- Gửi phản hồi Thích hoặc Không thích cho bài hướng dẫn. Hệ thống tổng hợp lượt phản hồi theo ngày mà không lưu danh tính. (#61)

### Changed
- Bổ sung công cụ chụp ảnh minh họa, tạo bản kê phát hành và kiểm tra cấu trúc dữ liệu Knowledge Hub trong CI. (#55) (#71) (#73)
- CI cảnh báo các bài hướng dẫn có thể cần cập nhật dựa trên dòng thay đổi trong pull request. (#66) (#88)

### Fixed
- Sửa cách giao diện xử lý quyền khi bật RBAC ENFORCE, gồm các màn hình tính năng nâng cao và tab Dòng tiền, đồng thời sửa các mã quyền sai. (#79) (#83) (#52) (#60)
- Trả mã lỗi phù hợp khi bản ghi nghiệp vụ bị thiếu hoặc dữ liệu không hợp lệ, thay cho lỗi máy chủ. (#77)
- Khắc phục lỗi có thể gặp khi sử dụng giao diện và kiểm tra kiểu TypeScript trong CI. (#76)
- Cải thiện khả năng tiếp cận của Knowledge Hub và bổ sung kiểm tra hồi quy cho các bài hướng dẫn. (#68)

### Security
- Siết giới hạn tần suất cho các điểm truy cập công khai, tăng cường an toàn cho mã xác thực dùng một lần và chuẩn hóa kiểm tra yêu cầu công khai, tải tệp. (#82) (#84)

### Performance
- Tăng tốc các danh sách nghiệp vụ bằng cách lọc dữ liệu trong cơ sở dữ liệu và giảm số truy vấn lặp. (#81)
- Thu gọn mã JavaScript khi đóng gói để giảm khoảng 29% dung lượng JavaScript tải ban đầu. (#87)

### Docs
- Mở rộng hướng dẫn bắt đầu, thao tác chung, bán hàng, kho, tài chính và sản xuất. (#48) (#49) (#50) (#51) (#52) (#53)
- Bổ sung hướng dẫn nhân sự, thiết kế, dự án, marketing, website, AI, quản trị, tích hợp và thuật ngữ. (#59) (#62) (#63) (#64) (#65)
- Mở rộng thư viện quy trình nghiệp vụ và câu hỏi thường gặp. (#56) (#69)
- Bổ sung hướng dẫn theo vai trò và ngành, đồng thời liên kết bài nghiệp vụ với thuật ngữ và quy trình liên quan. (#67) (#70) (#89) (#91)
- Cập nhật tài liệu đánh giá mức độ sẵn sàng bật RBAC ENFORCE và danh mục kiểm kê quyền. (#78) (#90)

### Lưu ý nâng cấp
- Khi nâng cấp cơ sở dữ liệu, áp dụng migration `1795318000000-HelpArticleFeedbackDaily` để lưu số lượt phản hồi bài hướng dẫn theo ngày. (#61)
- Quản trị viên có thể chạy `npm run kh:manifest` để tạo bản kê Knowledge Hub và `npm run rbac:inventory` để kiểm kê các điểm truy cập theo quyền. (#71) (#90)

## [1.0.0-demo] - 2026-08-15

### Added
- 🚀 Initial public open-source release of ERP4U.
- 🔒 AES-256-GCM Column-Level Encryption for PII data across 6 core entities.
- 🌱 Comprehensive Vietnamese mock business seed data suite.
- 🐳 Self-contained Docker Compose one-command demo stack.
- 🔔 Native Server-Sent Events (SSE) notification streaming.
- 📋 Modular ERP features: Sales, BOM, Production, Inventory, HR, Finance, Purchasing.
- 📄 AGPL-3.0 Open Source Licensing & community contribution guidelines.
