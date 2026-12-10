"""Render an animated replay of the real trace from scripts/agent_demo.py."""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    source = ROOT / "artifacts" / "agent_demo_trace.json"
    proof = json.loads(source.read_text(encoding="utf-8"))
    font_path = Path("C:/Windows/Fonts/segoeui.ttf")
    regular = ImageFont.truetype(str(font_path), 24) if font_path.exists() else ImageFont.load_default()
    small = ImageFont.truetype(str(font_path), 17) if font_path.exists() else ImageFont.load_default()
    title = ImageFont.truetype(str(font_path), 32) if font_path.exists() else ImageFont.load_default()
    frames = []
    runs = proof["trace"]["runs"]
    for count in range(len(runs) + 1):
        img = Image.new("RGB", (1100, 680), "#10251e")
        draw = ImageDraw.Draw(img)
        draw.text((36, 26), "OPTIFACT | Agent execution replay", font=title, fill="white")
        draw.text((36, 78), "Recorded trace from a synthetic mission; results are simulated", font=small, fill="#b9dac8")
        for i, run in enumerate(runs[:count]):
            draw.text((48, 125 + i * 48), f"{i + 1}. {run['agent']}", font=regular, fill="#e4f6ec")
            draw.text((720, 129 + i * 48), f"{run['status']}  |  {len(run['tool_calls'])} calls", font=small, fill="#a7e2b4")
        if count == len(runs):
            draw.text((36, 535), f"Validation: {proof['plan']['validation']['summary']}", font=regular, fill="white")
            draw.text((36, 578), f"Execution before approval: HTTP {proof['pre_approval_execution_http_status']}",
                      font=regular, fill="#ffd08a")
        frames.append(img)
    output = ROOT / "artifacts" / "agent_demo_replay.gif"
    frames[0].save(output, save_all=True, append_images=frames[1:], duration=[1200] * (len(frames) - 1) + [4500],
                   loop=0, optimize=True)
    print(f"Saved {output} from {source}")


if __name__ == "__main__":
    main()
