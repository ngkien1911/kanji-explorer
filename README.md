# NikaGlow · Kanji Explorer

[Tra cứu Kanji trên NikaGlow](https://nikaglow.io.vn/) theo âm Hán Việt, nghĩa tiếng Việt và cấp độ JLPT. Xem [giới thiệu](https://nikaglow.io.vn/gioi-thieu) hoặc bắt đầu với [80 chữ Kanji N5](https://nikaglow.io.vn/jlpt/n5).

## Astro 5 · Svelte 5 · Vercel · Supabase

Phiên bản web production tối ưu SEO, tải siêu nhẹ theo chunk và sẵn sàng dashboard quản trị traffic + feedback người dùng. Giữ nguyên hoàn toàn mốc MVP `../ui-preference/kanji-explorer/v43/` làm chuẩn đối chiếu.

## Kiến trúc
- **Trang từ điển tĩnh (SSG / CDN):**
  - `/` — lưới tương tác 14×3 (chỉ tải `index.json` ~182 KB gzip thay vì 4,38 MB; nét SVG và từ vựng tải lười theo 64 chunk ~26 KB gzip; tìm **Nghĩa** tải lười `lex-search.json`).
  - `/kanji/[char]` — **2.383 trang chi tiết Kanji tĩnh** chuẩn SEO (HTML ngữ nghĩa, JSON-LD `DefinedTerm` & `BreadcrumbList`).
  - `/jlpt/n5..n1`, `/wanikani/1-10..51-60`, `/wanikani/ngoai-wk`, `/lop/1..6`, `/lop/thcs`, `/lop/ten-rieng`, `/bo-thu`, `/bo-thu/1..214`, `/credits`.
- **Route động (`prerender = false`, chạy trên Vercel Serverless/Edge):**
  - `POST /api/feedback` — nhận góp ý chung và báo lỗi theo từng chữ (có honeypot chống bot).
  - `POST /api/track` — ghi sự kiện `page_view`, `kanji_open`, `search_miss` ẩn danh.
  - `GET /api/admin/stats` & `GET/PATCH /api/admin/feedback` — bảo vệ bằng Supabase Auth + danh sách `ADMIN_EMAILS`.
  - `/admin` — dashboard xem traffic, top Kanji, từ khóa tìm không thấy và hộp thư góp ý (kèm nút **Copy JSON** để cập nhật ngược vào `data-builder`).

## Chạy cục bộ
```powershell
npm install
npm run prepare-data
npm run dev
```

## Kiểm tra & Build
```powershell
npm run check
npm run build
```

## Thiết lập Supabase & Vercel
1. Tạo dự án Supabase và chạy [`supabase/schema.sql`](supabase/schema.sql) trong SQL Editor.
2. Sao chép `.env.example` thành `.env` (hoặc điền trên Vercel Environment Variables):
   - `PUBLIC_SITE_URL`
   - `PUBLIC_SUPABASE_URL`
   - `PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (tùy chọn, chỉ ở server)
   - `ADMIN_EMAILS` (danh sách email phân tách dấu phẩy)
3. Tạo và xác nhận tài khoản quản trị trong Supabase Auth. Email phải có trong `ADMIN_EMAILS` và trong `private.admins` khi dùng RLS với khóa công khai. Kiểm tra danh sách email trong SQL trước khi chạy.

4. Deploy repo `kanji-explorer-web` lên Vercel (tự nhận diện Astro + Vercel adapter).

### Đọc số liệu tại `/admin`

- Hộp thư hỗ trợ tìm chữ, nội dung và ghi chú, lọc theo loại và trạng thái. Ghi chú chỉ dành cho quản trị viên. Trạng thái “Đã sửa” không tự thay đổi dữ liệu từ điển.
- Chọn **Lưu lượng truy cập** và bấm vào một chỉ số để đổi biểu đồ. Mỗi lần tải trang công khai tính một lượt xem. Chỉ số này có thể bao gồm nhiều lần xem của cùng một người. Ngày được tính theo UTC với cấu hình mặc định của Supabase.
- Truy vấn ổn định sau 900 ms được đếm một lần. Truy vấn không có kết quả được tính thêm vào nhóm tìm kiếm thất bại. Dữ liệu cũ có thể thiếu lượt tìm kiếm và lượt xem ngoài trang chủ.
- Các bảng xếp hạng dùng 30 ngày gần nhất. Trang và nguồn dựa trên tối đa 1.000 lượt xem mới nhất. Nguồn trống gồm cả lượt truy cập bị trình duyệt ẩn thông tin giới thiệu.
- Đặt `PUBLIC_SITE_URL` thành địa chỉ website chính trước khi build để đồng bộ canonical, JSON-LD, robots.txt và sitemap.
