import path from 'path';
import dotenv from 'dotenv';

// Đọc .env từ thư mục gốc dự án
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

import { createApp } from './app';

const port = Number(process.env.PORT || '3100');
const host = process.env.HOST || '127.0.0.1';

const app = createApp();

app.listen(port, host, () => {
  console.log(`[Báo giảng Đam San V2] API đang chạy tại http://${host}:${port}`);
});
