# Góc viết Vũ Văn Khánh

MVP website **góc viết cá nhân** về kinh tế, xã hội và đời sống. Đây không phải trang tin tức và không phải hệ thống tổng hợp báo chí.

Kiến trúc: **Astro static + Git content + Cloudflare Pages + Workers API + D1 + Turnstile + MCP local cho Muse**. R2 là tùy chọn, chưa bind production.

## Đã có trong MVP

- Trang chủ cá nhân, chuyên mục, trang chuỗi “Ai lấy mất đứa con thứ hai?”, trang bài viết.
- Bài mở đầu + 8 bài chính đã tách từ `../your_files/chuoi-bai-viet-dao-sau-ti-suat-sinh-thap-viet-nam.md`.
- Trang giới thiệu, chính sách bình luận, bản quyền/DMCA, quyền riêng tư, 404.
- SEO cơ bản: canonical, Open Graph, JSON-LD, sitemap, RSS, robots.txt.
- Cấu hình tùy biến tại `src/config/site.json`: tên trang, khẩu hiệu, tác giả, màu, bố cục, chuyên mục ẩn/hiện và thứ tự.
- Trang `/admin/` là Sveltia CMS, đăng nhập bằng GitHub OAuth qua Worker `vuvankhanh-cms-auth`; chạm logo 5 lần là lối tắt vào admin.
- Worker API cho bình luận, đăng ký bản tin, settings override, kiểm duyệt, upload ảnh R2 và webhook.
- D1 schema/migration.
- MCP server local với draft → review → approve → publish, scoped scopes, audit log và idempotency.
- Webhook contract có HMAC cho GitHub và comment-created.
- Test cho workflow MCP, settings validation và HMAC.

## Chạy local

Yêu cầu Node.js 20+.

```bash
cd ~/workspace/du-lieu-doi-song
npm install
npm run dev
```

Mở URL Astro in ra, thường là `http://localhost:4321`.

Kiểm tra:

```bash
npm test
npm run check
npm run build
npm run preview
```

Nhập lại chuỗi bài từ file nguồn:

```bash
npm run import:series
# hoặc chỉ định file khác:
node scripts/import-series.mjs /path/to/source.md
```

Lưu ý: lệnh import sẽ ghi đè 9 file bài trong chuỗi. Sao lưu hoặc commit trước khi chạy lại.

## Cấu trúc thư mục

```text
src/
  components/       Header, Footer, PostCard, Comments, Newsletter
  config/site.json  Cấu hình thương hiệu/màu/bố cục/chuyên mục
  content/posts/    Bài viết Markdown
  layouts/          Layout chung + SEO
  pages/            Trang chủ, chuyên mục, chuỗi, bài, admin, RSS
worker/
  src/index.js      Cloudflare Worker API
  src/security.js   HMAC/timing-safe helpers
  migrations/       D1 schema
  wrangler.toml     Cấu hình Worker/D1/R2
tools/mcp/
  core.mjs          Logic quản lý bài/cấu hình dùng chung cho test
  server.mjs        MCP stdio server
docs/
  api-mcp-webhook.md
tests/
  core.test.mjs
```

## Muse đăng/sửa bài bằng MCP

Chạy MCP server:

```bash
MUSE_MCP_TOKEN='<long-random-token>' \
MUSE_MCP_SCOPES='posts:read,posts:write,posts:publish,settings:write,comments:read,comments:moderate' \
npm run mcp
```

Chỉ local development mới dùng:

```bash
ALLOW_LOCAL_UNAUTHENTICATED=1 npm run mcp
```

Luồng bắt buộc:

1. Muse gọi `create_draft`.
2. Muse sửa bằng `update_draft` nếu cần.
3. Muse gọi `request_review`.
4. Join xem preview và duyệt rõ ràng.
5. Gọi `approve_post` với `approvedBy: "join"`.
6. Gọi `publish_post` với `confirm: true`.
7. Commit/push Git để Cloudflare Pages build bản public.

MCP không tự commit, không tự deploy và không tự phê duyệt thay join.

Chi tiết tools/API/webhook: [`docs/api-mcp-webhook.md`](docs/api-mcp-webhook.md).

## Deploy Cloudflare Pages `*.pages.dev`

Production hiện tại: `https://vuvankhanh.pages.dev`, Pages project `vuvankhanh`, GitHub repo `joinken2006-ops/dulieuvadoisong`. Quy trình tham khảo khi dựng lại:

1. Tạo GitHub repository và push mã nguồn.
2. Vào Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git.
3. Chọn repository.
4. Build command: `npm run build`
5. Build output directory: `dist`
6. Đặt biến môi trường build:
   - `SITE_URL=https://<project-name>.pages.dev`
   - `PUBLIC_API_BASE_URL=https://<worker-name>.<account>.workers.dev`
   - `PUBLIC_TURNSTILE_SITE_KEY=<site-key>`
7. Deploy. Cloudflare cấp subdomain miễn phí dạng `https://<project-name>.pages.dev`.

Production env đã có `SITE_URL`, `PUBLIC_API_BASE_URL`, `PUBLIC_TURNSTILE_SITE_KEY` và `NODE_VERSION=22` cho cả production/preview.

### Domain riêng

- `*.pages.dev`: miễn phí, phù hợp giai đoạn thử nghiệm.
- Domain riêng: phải mua/gia hạn tên miền hằng năm, sau đó gắn vào Pages và cập nhật `SITE_URL`, canonical, CORS, Turnstile hostname.
- Không cần mua domain ngay để kiểm chứng nội dung và giao diện.

## Worker API + D1 + Turnstile production

- Worker: `vuvankhanh-api` tại `https://vuvankhanh-api.joinken2006.workers.dev`
- D1: `vuvankhanh-site` (`c03540b4-c67b-4c11-910e-011fc4961ae8`), migrations `0001_init.sql` và `0002_comments_email.sql` đã áp dụng.
- Turnstile managed widget gắn với `vuvankhanh.pages.dev`; site key là public build env, secret chỉ nằm trong Worker.
- Bình luận sạch hiện ngay; bình luận có link/thông tin liên hệ/dấu hiệu spam chờ duyệt và không hiện công khai.
- Kiểm duyệt hiện tại: join nhắn Muse để liệt kê/duyệt/từ chối/ẩn bình luận qua Cloudflare D1. Không đưa admin token vào chat/frontend. Trang kiểm duyệt tự phục vụ nên làm sau, bảo vệ bằng Cloudflare Access hoặc GitHub OAuth.
- Email đăng ký được lưu `pending` trong D1. Chưa nối nhà cung cấp gửi thư nên chưa gửi email xác nhận; giao diện nói rõ điều này.
- Bật gửi thư thật bằng một trong hai cách, nhập secret trực tiếp trong Cloudflare Worker `vuvankhanh-api` → Settings → Variables and Secrets:
  1. Buttondown (khuyến nghị giai đoạn đầu): tạo tài khoản/newsletter, lấy API key, đặt `BUTTONDOWN_API_KEY`. Buttondown sẽ gửi thư xác nhận double-opt-in cho đăng ký mới.
  2. Brevo: tạo list + mẫu double-opt-in, đặt `BREVO_API_KEY`, `BREVO_LIST_ID`, `BREVO_DOI_TEMPLATE_ID`.
- Không gửi API key qua chat và không commit secret vào Git.

## Biến môi trường

Xem `.env.example`.

Build-time public:

- `SITE_URL`
- `PUBLIC_API_BASE_URL`
- `PUBLIC_TURNSTILE_SITE_KEY`

Local MCP:

- `MUSE_MCP_TOKEN`
- `MUSE_MCP_SCOPES`
- `SITE_API_BASE_URL`
- `MUSE_API_TOKEN`
- `ALLOW_LOCAL_UNAUTHENTICATED=1` chỉ cho local

Worker secrets:

- `ADMIN_API_TOKEN`
- `MUSE_API_TOKEN`
- `GITHUB_WEBHOOK_SECRET`
- `INTERNAL_WEBHOOK_SECRET`
- `TURNSTILE_SECRET_KEY`
- `IP_HASH_SALT`
- `COMMENT_WEBHOOK_URL` tùy chọn
- `CLOUDFLARE_DEPLOY_HOOK_URL` tùy chọn

## Bảo mật trước khi public

- [x] `/admin/*` dùng GitHub OAuth qua Sveltia CMS Authenticator.
- [x] Bật Turnstile thật cho bình luận/email.
- [ ] Đổi mọi token mẫu/placeholder; dùng token dài, ngẫu nhiên, scoped.
- [ ] Giới hạn `ALLOWED_ORIGINS` theo domain thật.
- [ ] Kiểm tra D1 migration trên remote và sao lưu định kỳ.
- [ ] Kiểm tra upload R2: loại file, dung lượng, quyền ghi.
- [x] Rate limit POST comments/subscribers bằng D1 theo mã băm IP.
- [ ] Cấu hình email double-opt-in và hủy đăng ký thật.
- [ ] Điền email liên hệ/bản quyền thật.
- [ ] Tạo tài khoản DMCA thật nếu muốn gắn badge; không gắn badge giả.
- [ ] Rà soát chính sách riêng tư theo analytics/email/Turnstile thực tế.
- [ ] Kiểm tra bài viết, nguồn, ngày đăng và lịch phát hành.
- [ ] Kiểm tra mobile, tốc độ, accessibility và link hỏng.
- [ ] Thiết lập Search Console, sitemap và analytics nếu muốn.

## Giới hạn MVP

- Đã deploy Pages, GitHub CMS admin, API Worker, D1 và Turnstile. R2/DMCA chưa cấu hình.
- Settings trong D1 là override cho API; trang tĩnh vẫn build từ `src/config/site.json`. Cần sync job hoặc MCP commit để đồng bộ.
- Newsletter mới lưu pending subscriber; chưa gửi email xác nhận/bản tin cho tới khi nối Buttondown hoặc Brevo.
- Bình luận production hoạt động qua Worker + D1 + Turnstile.
- Chưa có trình soạn thảo WYSIWYG, quản lý ảnh trực quan, tìm kiếm toàn văn hoặc phân quyền nhiều tác giả.
- Preview draft cần branch/preview deployment riêng; Astro static hiện chỉ build bài `published`.
