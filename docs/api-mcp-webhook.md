# API, MCP và webhook contract

## Nguyên tắc sở hữu dữ liệu

- Bài viết và cấu hình giao diện nằm trong Git: `src/content/posts/*.md`, `src/config/site.json`.
- Bình luận, người đăng ký, audit log và webhook events nằm trong Cloudflare D1.
- Ảnh upload nằm trong Cloudflare R2.
- Muse không sửa trực tiếp bản public. Luồng bắt buộc: `draft → in_review → approved → published → commit/deploy`.

## MCP server local

Chạy:

```bash
MUSE_MCP_TOKEN='<long-random-token>' npm run mcp
```

Chỉ dùng cho phát triển local:

```bash
ALLOW_LOCAL_UNAUTHENTICATED=1 npm run mcp
```

Biến môi trường:

- `MUSE_MCP_TOKEN`: token phiên MCP local. Server từ chối chạy nếu thiếu, trừ khi bật cờ local rõ ràng.
- `MUSE_MCP_SCOPES`: danh sách scope, ví dụ `posts:read,posts:write,posts:publish,settings:write,comments:read,comments:moderate`.
- `SITE_API_BASE_URL`: URL Worker API để đọc/duyệt bình luận.
- `MUSE_API_TOKEN`: bearer token scoped cho Worker API.

### Tools

| Tool | Scope | Tác dụng |
|---|---|---|
| `list_posts` | `posts:read` | Liệt kê bài theo status/category/series |
| `get_post` | `posts:read` | Đọc frontmatter + Markdown |
| `create_draft` | `posts:write` | Tạo draft, không ghi đè bài cũ |
| `update_draft` | `posts:write` | Sửa draft; sửa published cần cờ riêng |
| `request_review` | `posts:write` | `draft → in_review` |
| `approve_post` | `posts:publish` | Ghi nhận `approvedBy`; chỉ gọi sau khi join duyệt |
| `publish_post` | `posts:publish` | `approved → published`, yêu cầu `confirm=true` |
| `get_site_settings` | `posts:read` | Đọc cấu hình trang |
| `update_site_settings` | `settings:write` | Cập nhật màu/bố cục/chuyên mục |
| `list_comments` | `comments:read` | Đọc bình luận qua Worker |
| `moderate_comment` | `comments:moderate` | Duyệt/từ chối/spam |

`create_draft`, `update_draft`, `publish_post`, `update_site_settings`, `moderate_comment` nhận `idempotencyKey`. Audit local ghi tại `.data/audit.ndjson` và không commit thư mục `.data/`.

## Worker API

Base URL production dự kiến: `https://du-lieu-doi-song-api.<account>.workers.dev` hoặc domain riêng sau này.

| Method | Endpoint | Auth | Ghi chú |
|---|---|---|---|
| GET | `/health` | Public | Kiểm tra Worker |
| GET | `/api/comments?postSlug=...` | Public | Chỉ trả bình luận approved |
| POST | `/api/comments` | Public + Turnstile | Luôn tạo trạng thái pending |
| POST | `/api/subscribers` | Public + Turnstile | Tạo pending; cần gửi double-opt-in bằng dịch vụ email |
| GET | `/api/settings` | Public | Đọc D1 override nếu có |
| PUT | `/api/admin/settings` | Bearer scoped | Lưu D1 override + audit |
| GET | `/api/admin/comments?status=pending` | Bearer scoped | Đọc hàng đợi kiểm duyệt |
| PATCH | `/api/admin/comments/:id` | Bearer scoped | Moderate + audit |
| POST | `/api/admin/media` | Bearer admin | Upload ảnh tối đa 8 MB lên R2 |
| GET | `/media/:key` | Public | Phục vụ ảnh R2 |
| POST | `/webhooks/github` | HMAC | Nhận GitHub push/deploy events |
| POST | `/webhooks/comment-created` | HMAC | Nhận sự kiện nội bộ |

Header ghi dữ liệu nên kèm:

```http
Idempotency-Key: <uuid>
X-Actor: muse
Authorization: Bearer <scoped-token>
```

Không đưa token vào URL, log hoặc mã nguồn frontend.

## Webhook

### GitHub → Worker

- Endpoint: `POST /webhooks/github`
- Header: `X-GitHub-Event`, `X-GitHub-Delivery`, `X-Hub-Signature-256: sha256=<hex>`
- Secret: `GITHUB_WEBHOOK_SECRET`
- Worker xác minh HMAC-SHA256 trên raw body trước khi parse JSON.
- Event được lưu vào `webhook_events` với unique `(provider, delivery_id)` để chống xử lý trùng.
- Nếu event `push` và có secret `CLOUDFLARE_DEPLOY_HOOK_URL`, Worker gọi deploy hook. Khi dùng Cloudflare Pages Git integration, deploy hook thường không cần thiết.

### Comment created → hệ thống ngoài/Muse

Worker có thể gửi `POST` tới `COMMENT_WEBHOOK_URL` với body:

```json
{
  "type": "comment.created",
  "data": {
    "id": "comment_...",
    "postSlug": "bai-1-nguoi-viet-van-muon-hai-con",
    "authorName": "Tên hiển thị",
    "body": "Nội dung",
    "status": "pending",
    "createdAt": "2026-12-30T00:00:00.000Z"
  },
  "sentAt": "2026-12-30T00:00:00.000Z"
}
```

Header `X-Signature: sha256=<HMAC hex>` dùng `INTERNAL_WEBHOOK_SECRET`. Bên nhận phải xác minh chữ ký trên raw body, kiểm tra thời gian và chống replay bằng `data.id`.

## Bảo mật production

- Bảo vệ `/admin/*` bằng Cloudflare Access hoặc GitHub OAuth.
- Worker admin API dùng token scoped riêng cho admin và Muse; xoay token định kỳ.
- Bật Turnstile thật: site key ở frontend, secret key chỉ ở Worker.
- Giới hạn CORS theo domain thật.
- Không public email bình luận.
- Sao lưu D1 và export Git định kỳ.
- Không coi trang `/admin` hiện tại là đã có đăng nhập; đó là prototype local.

## Production comments + email foundation (2026-12-30)

- Website: `https://vuvankhanh.pages.dev`
- API Worker: `https://vuvankhanh-api.joinken2006.workers.dev`
- D1: `vuvankhanh-site` (`c03540b4-c67b-4c11-910e-011fc4961ae8`)
- Turnstile widget is bound to `vuvankhanh.pages.dev` (including Pages preview subdomains); the secret exists only as a Worker secret.
- CORS allows the production origin and `https://*.vuvankhanh.pages.dev` preview origins. Public POST endpoints also require an allowed `Origin`.
- Anti-spam layers: Turnstile, honeypot, minimum form-fill time, D1 rate limits by salted IP hash, duplicate detection, and content classification.
- Clean comments are approved immediately. Comments with links, contact details, spam keywords, repeated characters, or excessive caps stay `pending` and are not returned by the public API.
- Moderation path for now: join asks Muse to list/approve/reject/hide pending or abusive comments; Muse can do that through the connected Cloudflare D1 API without exposing an admin token in chat or frontend. A self-service moderation page should be added later behind Cloudflare Access or GitHub OAuth; do not publish `ADMIN_API_TOKEN`.
- Email signups are stored in D1 as `pending`. Until an email provider is connected, no confirmation email is sent and the UI says so.
- Provider-ready paths:
  - Buttondown: set Worker secret `BUTTONDOWN_API_KEY`. New signups are sent to Buttondown, which sends its double-opt-in confirmation email.
  - Brevo: set Worker secrets `BREVO_API_KEY`, `BREVO_LIST_ID`, and `BREVO_DOI_TEMPLATE_ID`. New signups use Brevo's double-opt-in endpoint.
- Local confirm/unsubscribe token endpoints exist for a future custom sender. Only token hashes are stored; raw tokens must be generated at send time and never logged or returned by the signup API.
