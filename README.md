# Kanji Explorer Web (`Astro 5 + Svelte 5 + Vercel + Supabase`)

Phiên bản web production tối ưu SEO, tải siêu nhẹ theo chunk và sẵn sàng dashboard quản trị traffic + feedback người dùng. Giữ nguyên hoàn toàn mốc MVP `../ui-preference/kanji-explorer/v43/` làm chuẩn đối chiếu.

## Kiến trúc
- **Trang từ điển tĩnh (SSG / CDN):**
  - `/` — lưới tương tác 14×3 (chỉ tải `index.json` ~182 KB gzip thay vì 4,38 MB; nét SVG và từ vựng tải lười theo 64 chunk ~26 KB gzip; tìm **Nghĩa** tải lười `lex-search.json`).
  - `/kanji/[char]` — **2.383 trang chi tiết Kanji tĩnh** chuẩn SEO (HTML ngữ nghĩa, JSON-LD `DefinedTerm` & `BreadcrumbList`).
  - `/jlpt/n5..n1`, `/wanikani/1-10..51-60`, `/wanikani/ngoai-wk`, `/lop/1..6`, `/lop/thcs`, `/lop/ten-rieng`, `/bo-thu`, `/bo-thu/1..214`, `/credits`.
- **Route động (`prerender = false`, chạy trên Vercel Serverless/Edge):**
  - `POST /api/feedback` — nhận góp ý/báo lỗi theo từng chữ (có honeypot chống bot).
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
   - `SUPABASE_SERVICE_ROLE_KEY` (chỉ ở server)
   - `ADMIN_EMAILS` (danh sách email phân tách dấu phẩy)
3. Tạo tài khoản admin trong Supabase Auth trùng email trong `ADMIN_EMAILS`.
4. Deploy repo `kanji-explorer-web` lên Vercel (tự nhận diện Astro + Vercel adapter).
