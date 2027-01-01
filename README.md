# Cà Phê POS Pro (HTML5 / PWA Đa Nền Tảng)

Ứng dụng bán hàng quán cà phê & trà sữa **HTML5 + PWA** lấy cảm hứng giao diện thân thiện, trực quan kiểu **FABiBox (iPOS.vn)** — chạy mượt trên **Web (PC/Mac), iPad/iPhone, và Máy POS Android (Sunmi V2/V2s/T2, iMin D1/D4/M2)**, hoạt động **100% offline**.

## Tính năng chính
- **Bán hàng siêu tốc (FABiBox UX):** Tìm món không dấu (`cf sua`, `tra dao`), bấm nút `+` trên món để thêm nhanh 1 chạm hoặc chạm vào thẻ món để chọn **Size / Mức đường / Mức đá / Topping / Ghi chú**.
- **Đa kênh & Phòng bàn:** Hỗ trợ **Mang đi**, **Tại bàn** (sơ đồ Tầng 1, Tầng 2, Sân vườn — báo pha chế / in tạm tính), **Giao hàng**, và **Tạm giữ đơn**.
- **Thanh toán Tiền mặt & VietQR Động Offline:** Tự động gợi ý mệnh giá VND + tính tiền thối; tự sinh mã **VietQR chuẩn EMVCo / NAPAS 247** ngay trên máy không cần mạng.
- **Màn hình phụ khách hàng (`customer.html`):** Đồng bộ trực tiếp giỏ hàng + hiện mã VietQR cỡ lớn cho khách quét.
- **In nhiệt đa phương thức:** In hóa đơn khổ **58mm / 80mm**, **Phiếu pha chế (Bar)**, và **Tem dán ly 50x30mm** (tự chia `1/3`, `2/3`, `3/3`), hỗ trợ cả **Trình duyệt / Android Print Service** và **RawBT** cho máy POS Android.
- **Quản lý Ca (Mở ca / Chốt ca Z-Report), Lịch sử đơn, Hủy đơn có PIN quản lý (`1234`), Audit Log, Quản lý Thực đơn (bật/tắt Hết món 1 chạm), Xuất CSV & Sao lưu JSON.**

## Cách chạy & Cài thành App
1. **Chạy Web cục bộ (khuyên dùng để kích hoạt PWA Offline & Service Worker):**
   ```bash
   python3 -m http.server 8080
   ```
   Sau đó mở `http://localhost:8080` (hoặc địa chỉ IP LAN của máy tính trên điện thoại / máy POS Android cùng Wi-Fi).
2. **Cài thành App trên Máy POS Android / iPad / PC:**
   - Mở trang bằng **Chrome (Android/PC)** hoặc **Safari (iOS/iPadOS)** → chọn **"Cài App"** hoặc **"Thêm vào màn hình chính (Add to Home Screen)"** → mở toàn màn hình như app native và hoạt động offline!
3. **In 1 chạm không hộp thoại trên máy POS Android (Sunmi / iMin / máy in Bluetooth):**
   - Cài ứng dụng **RawBT** trên máy POS Android và ghép đôi máy in nội bộ/Bluetooth/USB.
   - Trong app POS này vào **Cài đặt → Phương thức in → chọn `RawBT Android POS`**.
