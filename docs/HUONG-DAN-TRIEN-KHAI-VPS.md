# Hướng dẫn triển khai an toàn trên VPS Windows Server 2022

## 1. Nguyên tắc cô lập an toàn
- **Không đụng vào ứng dụng Quản lí nội trú** (đang chạy cổng `3000`).
- **API Báo giảng V2** chỉ lắng nghe nội bộ `127.0.0.1:3100`.
- **PostgreSQL 17** chạy riêng cổng `5434`, cơ sở dữ liệu riêng `baogiang_v2` (tuyệt đối không dùng chung DB với bản cũ cho đến khi kiểm thử xong).
- **Frontend** biên dịch ra file tĩnh `apps/web/dist` để Nginx phục vụ trực tiếp với tên miền `baogiang.dtnt-damsan.edu.vn`.

## 2. Các bước cài đặt trên VPS
1. Sao lưu DB cũ (nếu có) trước khi thao tác bằng `scripts\backup-db.ps1`.
2. Giải nén mã nguồn vào thư mục `C:\Apps\baogiang-v2` (hoặc `D:\Apps\baogiang-v2`).
3. Tạo tệp `.env` từ `.env.example`, điền `DATABASE_URL` trỏ tới PostgreSQL cổng `5434` và đặt `SESSION_SECRET` ngẫu nhiên dài ít nhất 32 ký tự.
4. Chạy lần lượt:
   ```powershell
   npm install
   npx prisma db push
   npx prisma db seed
   npm run build
   ```
5. Tạo tác vụ **Windows Task Scheduler** chạy `node.exe apps\api\dist\index.js` trong thư mục dự án khi khởi động máy (tự khởi động lại sau 1 phút nếu dừng).
6. Tạo tác vụ **Windows Task Scheduler** chạy `powershell -ExecutionPolicy Bypass -File .\scripts\backup-db.ps1` lúc 02:00 sáng mỗi ngày.

## 3. Cấu hình Nginx (ví dụ cho `baogiang.dtnt-damsan.edu.vn`)
```nginx
server {
    listen 80;
    server_name baogiang.dtnt-damsan.edu.vn;

    root C:/Apps/baogiang-v2/apps/web/dist;
    index index.html;

    location /api/ {
        proxy_pass http://127.0.0.1:3100/api/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```
