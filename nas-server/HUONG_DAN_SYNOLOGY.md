# Hướng dẫn cài đặt Cà Phê POS Pro lên Synology NAS

Dùng **Synology NAS** làm máy chủ ngay tại quán giúp:
- **Đồng bộ siêu tốc (< 20ms)** giữa máy POS iPOS iTP76 và tất cả điện thoại nhân viên trong mạng Wi-Fi quán.
- **Mất mạng Internet vẫn đồng bộ & in từ xa bình thường trong LAN!**
- **Tự động sao lưu dữ liệu từng ngày** ngay trên ổ cứng NAS, miễn phí trọn đời.
- Kết hợp chạy **song song dự phòng với Supabase / Firebase** nếu bạn muốn xem từ xa hoặc sao lưu lên Cloud.

---

## Cách 1: Dùng Container Manager (Docker) — *Khuyên dùng cho Synology dòng `+` (DS220+, DS723+, DS920+, DS923+...)*

1. **Tải mã nguồn lên NAS:**
   - Mở **File Station** trên Synology DSM → vào thư mục `/docker/` → tạo thư mục mới tên **`coffee-pos-pro`**.
   - Tải file ZIP từ `https://github.com/MinhDuc-1997/coffee-pos-pro` (nút **Code → Download ZIP**), giải nén toàn bộ các file (`index.html`, `css/`, `js/`, `nas-server/`, ...) vào `/docker/coffee-pos-pro/`.
2. **Chạy máy chủ bằng Container Manager:**
   - Mở **Container Manager** → mục **Project** → bấm **Create**.
   - **Project name:** `coffee-pos`
   - **Path:** chọn `/docker/coffee-pos-pro/nas-server` *(hoặc copy `nas-server/docker-compose.yml` ra `/docker/coffee-pos-pro/` và sửa `./:/app:ro` nếu đặt ở thư mục gốc)*.
   - **Mẹo nhanh nhất:** Copy file `nas-server/docker-compose.yml` ra thẳng thư mục `/docker/coffee-pos-pro/`, rồi chọn Path = `/docker/coffee-pos-pro` → bấm **Next → Done**!
3. **Mở sử dụng ngay trong quán:**
   - Xem IP cố định của NAS (VD: `192.168.1.100`).
   - Mở trình duyệt trên **máy POS iPOS** và **điện thoại nhân viên** truy cập:
     **`http://192.168.1.100:8088`**
   - Vào **⚙️ Cài đặt → ☁️ Đồng bộ Đa thiết bị**:
     - Bật đồng bộ → nhập **Synology NAS URL** = `http://192.168.1.100:8088`
     - Chọn ưu tiên: **`Synology NAS chính → Dự phòng Supabase / Firebase`**
     - Trên máy POS iPOS gắn máy in iTP76: tích **`Máy này là TRẠM IN CHÍNH tại quầy`**.
     - Bấm **💾 Lưu cài đặt** → xong!

---

## Cách 2: Dùng Web Station + PHP — *Chạy được trên MỌI dòng Synology (kể cả dòng J không có Docker như DS120j, DS220j)*

1. Mở **Package Center** trên Synology DSM → cài **Web Station** và **PHP 8.x** (nếu chưa có).
2. Mở **File Station** → vào thư mục `/web/` → tạo thư mục **`coffee-pos`** và giải nén toàn bộ mã nguồn vào đó (nhớ cấp quyền ghi `Read/Write` cho nhóm `http` trên thư mục `/web/coffee-pos/nas-server/`).
3. Mở trên máy POS và điện thoại tại: **`http://<IP-NAS>/coffee-pos/`**
4. Vào **⚙️ Cài đặt → ☁️ Đồng bộ Đa thiết bị** → nhập **Synology NAS URL** = `http://<IP-NAS>/coffee-pos/nas-server/api.php` → bấm **🧪 Kiểm tra** → **💾 Lưu cài đặt**!

---

## Cách mở từ xa khi Chủ quán ở nhà (HTTPS miễn phí từ Synology)
1. Trên Synology DSM → **Control Panel → External Access → DDNS** → đăng ký tên miền miễn phí dạng **`tenquancuaban.synology.me`**.
2. Vào **Control Panel → Security → Certificate** → lấy chứng chỉ **Let's Encrypt** miễn phí cho `tenquancuaban.synology.me`.
3. Vào **Control Panel → Login Portal → Advanced → Reverse Proxy** → tạo rule:
   - Source: `HTTPS` | Hostname: `tenquancuaban.synology.me` | Port: `8443`
   - Destination: `HTTP` | Hostname: `localhost` | Port: `8088`
4. Mở port `8443` trên modem nhà mạng về IP NAS → từ đó đi đâu chủ quán cũng mở được **`https://tenquancuaban.synology.me:8443`** có khóa xanh HTTPS!
