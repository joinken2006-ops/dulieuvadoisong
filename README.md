# Góc viết Vũ Văn Khánh

Website **góc viết cá nhân** về kinh tế, xã hội và đời sống. Đây không phải trang tin tức và không phải hệ thống tổng hợp báo chí.

Kiến trúc: **Astro static + Git content + Cloudflare Pages + Workers API + D1 + Turnstile + MCP local cho Muse**. R2 là tùy chọn, chưa bind production.

## Đã có trong production

- Trang chủ cá nhân, chuyên mục, trang chuỗi “Ai lấy mất đứa con thứ hai?”, trang bài viết.
- Bài mở đầu + 8 bài chính đã tách từ `../your_files/chuoi-bai-viet-dao-sau-ti-suat-sinh-thap-viet-nam.md`.
- Trang giới thiệu, chính sách bình luận, bản quyền/DMCA, quyền riêng tư, 404.
- Trang `/video-podcast/` gom Video & Podcast từ link YouTube (watch/youtu.be/shorts/live) hoặc link podcast ngoài như Gemini Notebook/NotebookLM, Spotify, Apple Podcasts. Nội dung YouTube có ảnh bìa + bấm mới tải trình phát youtube-nocookie, không tự chạy; podcast ngoài có khung bấm-mới-tải để xem/nghe ngay trên web (CSP chỉ mở notebooklm.link.google và notebooklm.google.com cho Gemini Notebook) kèm nút Mở podcast mở tab mới nếu Google chặn nhúng; link NotebookLM cần đặt công khai. Thêm/sửa/xóa trong `/admin/` mục **Video & Podcast** (collection `src/content/media/`, chỉ `published` mới hiện).
- SEO/chia sẻ: canonical, Open Graph/Twitter PNG 1200×630 cho trang chủ, chuỗi bài và từng bài hiện có, JSON-LD, sitemap có `lastmod`, RSS và robots.txt. Chuyên mục chưa có bài đã xuất bản được ẩn khỏi điều hướng/trang chủ/footer/sitemap và tự hiện lại khi có bài.
- Cấu hình tùy biến tại `src/config/site.json`: tên trang, khẩu hiệu, tác giả, màu, bố cục, chuyên mục ẩn/hiện và thứ tự.
- Trang `/admin/` là Sveltia CMS, đăng nhập bằng GitHub OAuth qua Worker `vuvankhanh-cms-auth`; chạm logo 5 lần là lối tắt vào admin.
- Worker API cho bình luận, đăng ký bản tin, settings override, kiểm duyệt, upload ảnh R2 và webhook.
- D1 schema/migration.
- MCP server local với draft → review → approve → publish, scoped scopes, audit log và idempotency.
- Webhook contract có HMAC cho GitHub và comment-created.
- Tìm kiếm không dấu, mục lục bài, thanh tiến trình đọc, chia sẻ Facebook/Zalo/sao chép liên kết, bài liên quan/trước/sau, chỉnh cỡ chữ và chế độ sáng/tối được nhớ trong trình duyệt.
- Trang `/moderation/` kiểm duyệt bình luận bằng GitHub device flow, chỉ tài khoản quản trị kho bài viết mới truy cập được.
- Test cho workflow MCP, settings validation, HMAC, chống spam và kiểm duyệt.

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
- Kiểm duyệt: join tự quản lý tại `https://vuvankhanh.pages.dev/moderation/` bằng GitHub device flow; hệ thống kiểm tra đúng tài khoản và quyền quản trị kho `dulieuvadoisong`. Không đưa admin token vào chat/frontend.
- Email đăng ký được lưu trong D1 và chuyển cho Buttondown; Buttondown đã được cấu hình trong Worker và gửi thư xác nhận double-opt-in cho đăng ký mới. Vì header bypass của Buttondown không cứu được địa chỉ vừa bị chặn trong giờ trước, Worker dành ngân sách toàn cục tối đa 4 lượt/giờ trong D1 và gửi bypass ngay ở yêu cầu đầu tiên cho đăng ký đã qua Turnstile; hết ngân sách thì gửi thường và không retry sau `subscriber_blocked`. Hai địa chỉ đã bị chặn có thể cần chờ đủ 1 giờ hoặc chủ tài khoản kiểm tra cài đặt firewall. Vẫn cần kiểm thử hộp thư thật sau mỗi lần đổi khóa.
- Bảo mật khóa Buttondown: khóa phải nằm ở dạng **Secret** trong Worker `vuvankhanh-api`. Nếu khóa từng lưu dạng biến thường, tạo khóa mới, nhập dạng Secret, deploy/kiểm tra health rồi thu hồi khóa cũ.
- Brevo vẫn là phương án dự phòng trong mã (`BREVO_API_KEY`, `BREVO_LIST_ID`, `BREVO_DOI_TEMPLATE_ID`) nhưng production hiện dùng Buttondown.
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
- [x] HSTS và CSP qua `public/_headers`; CSP vẫn cần `unsafe-inline` cho script/style inline của Astro và giao diện Sveltia CMS, nhưng script/connect/frame đã giới hạn theo nguồn thật. Turnstile chỉ tải ở trang có biểu mẫu bình luận/email.
- [x] Cấu hình Buttondown double-opt-in; còn cần xác nhận thư thật trong hộp thư và đổi khóa sang Secret nếu chưa làm.
- [x] Điền email liên hệ/bản quyền thật.
- [ ] Tạo tài khoản DMCA thật nếu muốn gắn badge; không gắn badge giả.
- [x] Rà soát chính sách riêng tư theo email/Turnstile/localStorage/cookie kiểm duyệt thực tế; Cloudflare Web Analytics đã bật.
- [ ] Kiểm tra bài viết, nguồn, ngày đăng và lịch phát hành.
- [ ] Kiểm tra mobile, tốc độ, accessibility và link hỏng.
- [x] Thiết lập Search Console, gửi sitemap và bật Cloudflare Web Analytics.

## Giới hạn và việc còn lại

- Đã deploy Pages, GitHub CMS admin, API Worker, D1 và Turnstile. R2/DMCA chưa cấu hình.
- Settings trong D1 là override cho API; trang tĩnh vẫn build từ `src/config/site.json`. Cần sync job hoặc MCP commit để đồng bộ.
- Newsletter đã nối Buttondown ở backend, nhưng đăng ký email công khai đang tạm ẩn bằng `newsletterEnabled: false` trong `src/config/site.json` để tập trung đăng bài/chia sẻ giai đoạn đầu; khối theo dõi hiển thị chuỗi bài + RSS. Bật lại bằng cách đổi cờ thành `true` (hoặc bật trong `/admin/`), deploy, rồi kiểm thử thư xác nhận tiếng Việt trước khi công bố. Chưa tự động gửi thông báo mỗi khi đăng bài.
- Bình luận production hoạt động qua Worker + D1 + Turnstile.
- Đã có tìm kiếm toàn văn phía trình duyệt; chưa có phân quyền nhiều tác giả. Quản lý ảnh hiện qua Sveltia CMS/Git, R2 chưa bind production.
- Chưa có lịch sao lưu/khôi phục D1 tự động đã kiểm thử; cần export định kỳ bình luận/người đăng ký và giữ bản sao ngoài Cloudflare.
- Zalo Bot nhận bài mới được hoãn tới khi website có độc giả; RSS là kênh theo dõi hiện tại trong lúc đăng ký email tạm ẩn.
- Search Console và Cloudflare Web Analytics đã cấu hình; email liên hệ/bản quyền công khai đã bổ sung, chưa có DMCA thật hoặc tên miền riêng.
- Preview draft cần branch/preview deployment riêng; Astro static hiện chỉ build bài `published`.
