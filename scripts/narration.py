"""Render the synthetic Hangzhou walkthrough entirely on-device.

Windows CPython 3.12, Microsoft Huihui (SAPI), pywin32, imageio-ffmpeg, numpy.
Run python -X utf8 scripts/narration.py from the project root. Movie capture
uses the absolute segment boundaries in .artifacts/timeline.json.
"""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tempfile
import wave

import imageio_ffmpeg
import numpy as np
from win32com.client import Dispatch

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".artifacts"
RATE = 22050
# One subtitle per line. When written figures and spoken forms differ, put
# the latter after "|". Values refer exclusively to server/sample.py.
SCRIPT = [
    ("intro", 20, [
        "上班路上，你愿意为一杯咖啡多走几分钟？",
        "这里是顺路开店。",
        "在杭州钱江新城的合成案例里，",
        "一个咖啡品牌已经有3家店。|一个咖啡品牌已经有三家店。",
        "再开两家，8个候选位置该怎么选？|再开两家，八个候选位置该怎么选？",
    ]),
    ("analysis", 19, [
        "给两家新店的月租预算，一共6万元。|给两家新店的月租预算，一共六万元。",
        "顾客最多愿意多走3分钟。|顾客最多愿意多走三分钟。",
        "把4个地铁出口和12个办公入口配对，|把四个地铁出口和十二个办公入口配对，",
        "保留直达步行不超过15分钟的35条路线。|保留直达步行不超过十五分钟的三十五条路线。",
    ]),
    ("sites", 19, [
        "扣除老店已覆盖的路线，",
        "逐一比较预算内的33个方案。|逐一比较预算内的三十三个方案。",
        "首选组合是来福士南和万象城西，",
        "合计月租5万7千元，|合计月租五万七千元，",
        "新增覆盖17条通勤路线。|新增覆盖十七条通勤路线。",
    ]),
    ("evidence", 21, [
        "为什么不直接选单店排名前两名？",
        "在验证实验室里，用同一批路线做个对照。",
        "前两名合开，有8条路线重复，|前两名合开，有八条路线重复，",
        "两家合计只新增覆盖13条。|两家合计只新增覆盖十三条。",
        "换成推荐组合，重复覆盖降到了1条。|换成推荐组合，重复覆盖降到了一条。",
    ]),
    ("route", 18, [
        "点开江锦路地铁口到平安金融中心的路线。",
        "直接走，要3分43秒。|直接走，要三分四十三秒。",
        "经过万象城西，多走2分45秒，|经过万象城西，多走两分四十五秒，",
        "刚好在顾客能接受的3分钟以内。|刚好在顾客能接受的三分钟以内。",
    ]),
    ("budget", 18, [
        "如果今年只开一家，先去考察哪里？",
        "直接把问题交给选址助手。",
        "重新计算后，来福士南排在第一。",
        "每月租金2万8千元，|每月租金两万八千元，",
        "单独新增覆盖11条路线。|单独新增覆盖十一条路线。",
    ]),
    ("detour", 20, [
        "再把开店数量调回两家。",
        "早高峰赶时间，顾客只愿意多走2分钟呢？|早高峰赶时间，顾客只愿意多走两分钟呢？",
        "刚才那条绕行路线已经超时。",
        "现在排在前面的是市民中心东和江锦路西，",
        "合计新增覆盖14条路线。|合计新增覆盖十四条路线。",
    ]),
    ("rent", 22, [
        "恢复默认条件，看看来福士南的成本。",
        "每单贡献14元，每月营业30天，|每单贡献十四元，每月营业三十天，",
        "每天至少卖124单，才能保本。|每天至少卖一百二十四单，才能保本。",
        "次选方案把第二家换到江锦路西，",
        "每月省6千元，少覆盖1条路线。|每月省六千元，少覆盖一条路线。",
    ]),
    ("lab", 20, [
        "签约之前，还要看推荐有多稳定。",
        "试着把万象城西的租金上调两成，",
        "推荐组合就超过了6万元的预算。|推荐组合就超过了六万元的预算。",
        "原来的次选组合排到了第一。",
        "所以，万象城西的租金值得优先核实。",
    ]),
    ("live", 21, [
        "切换到联网商圈，可以更换城市和地标。",
        "配置密钥后，助手通过高德 MCP 核对地点，|配置密钥后，助手通过高德 M C P 核对地点，",
        "用步行接口计算时间，逐段复核路线。",
        "本次演示未配置密钥，",
        "所有选址结果都来自合成样板。",
    ]),
    ("report", 19, [
        "把方案带到现场，先核对这份决策报告。",
        "早高峰从地铁口实际走一遍，",
        "看门禁是否开放，门头是否醒目。",
        "再向房东确认真实报价，",
        "回填租金，重新比较两个方案。",
    ]),
    ("end", 18, [
        "一条通勤路线，不能等同于一笔订单。",
        "顺路开店，让拓店团队看清楚，",
        "新店能多覆盖哪些路，",
        "为此每月多付多少钱，",
        "还有哪些条件一变，就应该重新选择。",
    ]),
]


def speak(voice, text: str, wav: Path) -> np.ndarray:
    stream = Dispatch("SAPI.SpFileStream")
    stream.Format.Type = 22  # 22.05 kHz, 16-bit, mono
    stream.Open(str(wav), 3, False)
    try:
        voice.AudioOutputStream = stream
        voice.Speak(text, 16)  # SPF_IS_NOT_XML
    finally:
        stream.Close()
    with wave.open(str(wav)) as reader:
        assert reader.getframerate() == RATE and reader.getsampwidth() == 2 and reader.getnchannels() == 1
        x = np.frombuffer(reader.readframes(reader.getnframes()), dtype="<i2").astype(float)
    # Eliminate SAPI's long trailing pauses. Apply mild per-phrase gain
    # matching while keeping transient peaks strictly below saturation.
    audible = np.flatnonzero(abs(x) > 60)
    x = x[max(0, audible[0] - 550):audible[-1] + 1000]
    x *= min(3500 / np.sqrt(np.mean(x*x)), 28500 / abs(x).max())
    fade = np.linspace(0., 1., 120)
    x[:120] *= fade
    x[-120:] *= fade[::-1]
    return np.rint(x).astype("<i2")


def tempo(x: np.ndarray, ratio: float) -> np.ndarray:
    # Time-stretch without shifting pitch. Raw signed PCM avoids codec delay.
    raw = ["-f", "s16le", "-ac", "1", "-ar", str(RATE)]
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-loglevel", "error", *raw, "-i", "pipe:0",
           "-af", f"atempo={ratio:.6f}", *raw, "pipe:1"]
    out = subprocess.run(cmd, input=x.tobytes(), stdout=subprocess.PIPE, check=True)
    return np.frombuffer(out.stdout, dtype="<i2")


def stamp(frame: int) -> str:
    secs, ms = divmod(round(frame*1000/RATE), 1000)
    mins, secs = divmod(secs, 60)
    return f"00:{mins:02}:{secs:02},{ms:03}"


def main():
    OUT.mkdir(exist_ok=True)
    voice = Dispatch("SAPI.SpVoice")
    voice.Voice = next(v for v in voice.GetVoices() if "Huihui" in v.GetDescription())
    timeline, captions = [], []
    total = sum(length for _, length, _ in SCRIPT)
    track = np.zeros(RATE*total, dtype="<i2")
    start = 0
    with tempfile.TemporaryDirectory(dir=OUT) as temp:
        for name, length, lines in SCRIPT:
            timeline.append({"id": name, "start": start, "end": start + length})
            phrases = [(s.split("|")[0], s.split("|")[-1]) for s in lines]
            assert max(len(x) for x, _ in phrases) <= 25
            gaps = [int(RATE*(.21 if text.endswith("，") else .36)) for text, _ in phrases[:-1]]
            target = RATE * (length - 2) - sum(gaps)
            voice.Rate = 0
            for attempt in range(3):
                parts = [speak(voice, phrase, Path(temp) / f"phrase_{i}.wav") for i, (_, phrase) in enumerate(phrases)]
                ratio = sum(map(len, parts)) / target
                if attempt == 2:
                    break
                if ratio < .88:
                    voice.Rate -= 1
                elif ratio > 1.10:
                    voice.Rate += 1
                else:
                    break
            parts = [tempo(x, ratio) for x in parts]
            margin = (RATE*length - sum(gaps) - sum(map(len, parts))) // 2
            assert margin > RATE * .90
            print(f"{name:10s}  {start:3}–{start + length:3}s  SAPI {voice.Rate:2d}  tempo {ratio:.3f}   margin {margin/RATE:.2f}s")
            current = start*RATE + margin
            for (text, _), samples, gap in zip(phrases, parts, gaps + [0]):
                end = current + len(samples)
                track[current:end] = samples
                captions.append(f"{len(captions)+1}\n{stamp(current)} --> {stamp(end+int(.10*RATE))}\n{text}\n\n")
                current = end + gap
            start += length
    with wave.open(str(OUT / "voice.wav"), "wb") as audio:
        audio.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        audio.writeframes(track.tobytes())
    (OUT / "captions.srt").write_text("".join(captions), encoding="utf-8")
    (OUT / "timeline.json").write_text(json.dumps(timeline, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
