# JobRadar — Tool quét & lọc khách tìm làm Website trên Facebook

Công cụ chạy **100% độc lập** bằng Node.js + Google Chrome (`playwright-core`) — không cần AI Agent, không cần Extension, không cần API Key.

## Tính năng chính
* **Săn Job trong Group (cả Group kín & công khai):** Tìm kiếm nội bộ trực tiếp trong từng Group đã tham gia (`/groups/<id>/search/?q=...`), tích hợp công cụ tìm Group mới trên Facebook.
* **Quét song song nhiều từ khóa:** Chọn nhiều từ khóa cùng lúc (1 từ khóa = 1 tab Chrome chạy song song), trả kết quả ngay khi từng tab xong, chống mất bài do Virtual Scroll và bắt link bài gốc trực tiếp từ GraphQL.
* **Bộ lọc 3 lớp thuần từ khóa (< 1ms):** Chặn bài từ Fanpage (`Page`), chặn bài có nhiều `#hashtag`, chặn bài chào hàng/tuyển dụng, chỉ giữ bài có tín hiệu người mua thật.
* **Tự động quét định kỳ (10–60 phút) + Telegram Alert:** Tự chạy ngầm và báo tin nhắn kèm link bài gốc.
* **Liên hệ 1-Click & Xuất Excel (`.xlsx`):** Tự trích xuất SĐT/Zalo, Email, Messenger, tạo sẵn mẫu tin nhắn và xuất danh sách ra Excel.

## Cách cài đặt & chạy (Windows / macOS)

Yêu cầu: **Node.js >= 18** và **Google Chrome**.

```bash
git clone https://github.com/banghuu11/JobRadar.git
cd JobRadar
npm install
npm start
```

Mở trình duyệt tại: `http://localhost:3456` → vào menu **Kết nối Facebook** đăng nhập 1 lần duy nhất là dùng ngay.
