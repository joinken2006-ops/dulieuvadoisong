#!/usr/bin/env python3
"""Generate branded OG PNGs/icons and UTF-8-safe base64 copies.

The GitHub snapshot connector used for this repository only accepts UTF-8
files. The generated PNGs are therefore also stored as .b64 text under
assets/share/ and decoded into public/ by the npm prebuild step.
"""

from __future__ import annotations

import base64
import io
import re
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
ASSETS = ROOT / "assets" / "share"

BROWN = (91, 52, 31)
BRICK = (179, 58, 43)
IVORY = (247, 239, 227)
SURFACE = (255, 250, 242)
TEXT = (43, 33, 27)
MUTED = (111, 93, 82)
LINE = (222, 205, 184)

SERIF_BOLD = "/usr/share/fonts/truetype/noto/NotoSerif-Bold.ttf"
SANS_BOLD = "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"
SANS = "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def wrap(draw: ImageDraw.ImageDraw, text: str, fnt: ImageFont.FreeTypeFont, max_width: int) -> list[str]:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if draw.textlength(candidate, font=fnt) <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    return lines


def save_png(image: Image.Image, relative: str) -> None:
    target = PUBLIC / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    # Flat brand artwork compresses well as an adaptive palette PNG while
    # retaining crisp Vietnamese diacritics.
    output = image.convert("P", palette=Image.Palette.ADAPTIVE, colors=160)
    buffer = io.BytesIO()
    output.save(buffer, format="PNG", optimize=True)
    data = buffer.getvalue()
    target.write_bytes(data)

    encoded_target = ASSETS / f"{relative}.b64"
    encoded_target.parent.mkdir(parents=True, exist_ok=True)
    encoded = base64.b64encode(data).decode("ascii")
    encoded_target.write_text("\n".join(textwrap.wrap(encoded, 100)) + "\n", encoding="ascii")
    print(f"{relative}: {image.width}x{image.height}, {len(data)} bytes")


def og_image(eyebrow: str, title: str, subtitle: str, relative: str) -> None:
    image = Image.new("RGB", (1200, 630), IVORY)
    draw = ImageDraw.Draw(image)

    # Quiet editorial frame and brand accents; no stock/fake imagery.
    draw.rounded_rectangle((48, 42, 1152, 588), radius=34, fill=SURFACE, outline=LINE, width=2)
    draw.rectangle((48, 42, 66, 588), fill=BRICK)
    draw.ellipse((1002, 356, 1128, 482), outline=(232, 211, 190), width=3)
    draw.ellipse((1034, 388, 1096, 450), fill=(246, 226, 207))
    draw.line((96, 512, 760, 512), fill=LINE, width=2)

    eyebrow_font = font(SANS_BOLD, 25)
    draw.text((96, 82), eyebrow.upper(), font=eyebrow_font, fill=BRICK)
    draw.rectangle((96, 126, 176, 133), fill=BRICK)

    for size in (68, 62, 56, 50, 46):
        title_font = font(SERIF_BOLD, size)
        lines = wrap(draw, title, title_font, 960)
        if len(lines) <= 3:
            break
    y = 158
    line_height = int(size * 1.18)
    for line in lines:
        draw.text((96, y), line, font=title_font, fill=BROWN)
        y += line_height

    subtitle_font = font(SANS, 29)
    all_subtitle_lines = wrap(draw, subtitle, subtitle_font, 930)
    subtitle_lines = all_subtitle_lines[:2]
    if len(all_subtitle_lines) > 2:
        second = subtitle_lines[1]
        while second and draw.textlength(second + '…', font=subtitle_font) > 930:
            second = second.rsplit(' ', 1)[0]
        subtitle_lines[1] = second + '…'
    y += 14
    for line in subtitle_lines:
        draw.text((96, y), line, font=subtitle_font, fill=MUTED)
        y += 38

    footer_font = font(SANS_BOLD, 27)
    domain_font = font(SANS, 24)
    draw.text((96, 532), "Góc viết Vũ Văn Khánh", font=footer_font, fill=TEXT)
    draw.text((690, 536), "vuvankhanh.pages.dev", font=domain_font, fill=MUTED)
    save_png(image, relative)


def icon(size: int, relative: str) -> None:
    scale = 4
    canvas = size * scale
    image = Image.new("RGB", (canvas, canvas), BROWN)
    draw = ImageDraw.Draw(image)
    # Serif V monogram with the brick-red full stop used in the favicon.
    v_font = font(SERIF_BOLD, int(canvas * 0.62))
    bbox = draw.textbbox((0, 0), "V", font=v_font)
    x = (canvas - (bbox[2] - bbox[0])) / 2 - bbox[0] - canvas * 0.035
    y = (canvas - (bbox[3] - bbox[1])) / 2 - bbox[1] - canvas * 0.035
    draw.text((x, y), "V", font=v_font, fill=IVORY)
    r = canvas * 0.075
    cx, cy = canvas * 0.76, canvas * 0.76
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=BRICK)
    image = image.resize((size, size), Image.Resampling.LANCZOS)
    save_png(image, relative)


def frontmatter(path: Path) -> dict[str, str]:
    source = path.read_text(encoding="utf-8")
    block = re.match(r"^---\n(.*?)\n---", source, re.S).group(1)
    values: dict[str, str] = {}
    for key in ("title", "description", "seriesLabel", "status"):
        match = re.search(rf'^{key}:\s*"(.*)"\s*$', block, re.M)
        if match:
            values[key] = match.group(1)
    return values


def main() -> None:
    og_image(
        "Góc viết cá nhân",
        "Góc viết Vũ Văn Khánh",
        "Viết theo sở thích cá nhân về kinh tế, xã hội và đời sống.",
        "og-default.png",
    )
    og_image(
        "Chuỗi bài đào sâu",
        "Ai lấy mất đứa con thứ hai?",
        "Tỉ suất sinh thấp ở Việt Nam: nhà ở, chăm trẻ, việc làm và chính sách gia đình.",
        "og/series-ai-lay-mat-dua-con-thu-hai.png",
    )

    for path in sorted((ROOT / "src/content/posts").glob("*.md")):
        data = frontmatter(path)
        if data.get("status") != "published":
            continue
        label = data.get("seriesLabel", "Bài viết")
        og_image(
            f"{label} · Dân số & gia đình",
            data["title"],
            data["description"],
            f"og/posts/{path.stem}.png",
        )

    icon(192, "icons/icon-192.png")
    icon(512, "icons/icon-512.png")
    icon(180, "icons/apple-touch-icon.png")


if __name__ == "__main__":
    main()
