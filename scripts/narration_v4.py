"""Build timestamped Chinese narration for the offline V4 demonstration on Windows."""
from __future__ import annotations

import json
from pathlib import Path
import sys
import tempfile
import wave

import numpy as np
from win32com.client import Dispatch

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / ".artifacts" / "v4-video"
sys.path.insert(0, str(ROOT))
from scripts.narration import RATE, speak, stamp


# Each sentence is its own cue. A spoken form after "|" prevents a speech
# synthesizer reading currency as separate digits. The numbers before the text
# are pauses *before* each line, including time for navigating between panels.
CHAPTERS = [
    ("start", "杭州选址", [
        ("hook", .50, "买咖啡多等一秒，为什么要换一家店？"),
        ("demo", .44, "用顺路开店，试试杭州钱江新城的合成样板。"),
        ("goal", .40, "从 8 个铺位里挑两家，月租预算一共 6 万元。|从八个铺位里挑两家，月租预算一共六万元。"),
        ("time", .33, "顾客愿意为这杯咖啡，多花 3 分钟。|顾客愿意为这杯咖啡，多花三分钟。"),
        ("sample", .60, "从地铁口到办公楼，直达 15 分钟内的有 35 条路线。|从地铁口到办公楼，直达十五分钟内的有三十五条路线。"),
        ("old", .30, "扣掉 3 家老店已经覆盖的路线，再比新增。|扣掉三家老店已经覆盖的路线，再比新增。"),
    ]),
    ("compare", "单店与组合", [
        ("rank", .82, "按单店排名，前两名是 B 和 A。"),
        ("duplicate", .35, "两家一起开，重复覆盖 8 条，只新增 13 条。|两家一起开，重复覆盖八条，只新增十三条。"),
        ("pair", .35, "保留 B，把 A 换成 C，重复就只剩 1 条。|保留 B，把 A 换成 C，重复就只剩一条。"),
        ("difference", .34, "新增达到 17 条，代价是每月多付 2,000 元。|新增达到十七条，代价是每月多付两千元。"),
        ("filter", .65, "点开新获得的路线，看看哪一条最值得去实走。"),
    ]),
    ("route", "绕行怎么算", [
        ("walk", .78, "从江锦路 C 口（M3）去杭州平安金融中心（O8）。|从江锦路 C 口，去杭州平安金融中心。"),
        ("direct", .32, "直接步行，需要 223 秒。|直接步行，需要两百二十三秒。"),
        ("first", .40, "绕到万象城西的 C 店，先走 264 秒。|绕到万象城西的 C 店，先走两百六十四秒。"),
        ("second", .32, "取完咖啡，再走 124 秒。|取完咖啡，再走一百二十四秒。"),
        ("math", .36, "两段相加，减去直达时间，绕行就占了 165 秒。|两段相加，减去直达时间，绕行就占了一百六十五秒。"),
        ("left", .34, "留给排队和取餐的，只有 15 秒。|留给排队和取餐的，只有十五秒。"),
    ]),
    ("wait", "多等一秒", [
        ("ask15", .80, "直接告诉选址助手，C 店排队 15 秒。|直接告诉选址助手，C 店排队十五秒。"),
        ("edge", .83, "一共多花 180 秒，刚好没超时。|一共多花一百八十秒，刚好没超时。"),
        ("still", .26, "所以，仍然选 B 和 C。"),
        ("ask16", .85, "接着问，那再多等一秒呢？"),
        ("follow", .75, "助手记得说的是 C 店，把等待改成了 16 秒。|助手记得说的是 C 店，把等待改成了十六秒。"),
        ("replaced", .33, "第二家店，换成了江锦路西的 H 店。"),
        ("saving", .35, "两组都能新增 16 条，选 B 和 H 每月少付 6,000 元。|两组都能新增十六条，选 B 和 H 每月少付六千元。"),
        ("lost", .70, "展开变化明细，获得两条，失去三条。"),
        ("over", .42, "刚才那条路，现在多用 181 秒，超了 1 秒。|刚才那条路，现在多用一百八十一秒，超了一秒。"),
    ]),
    ("offer", "少报一元", [
        ("ask23", .90, "如果把 C 店的月租谈到 23,000 元呢？|如果把 C 店的月租谈到两万三千元呢？"),
        ("tie", .84, "这次，两组的月租都是 51,000 元。|这次，两组的月租都是五万一千元。"),
        ("average", .36, "覆盖和租金都相同，就比平均额外耗时。"),
        ("short", .32, "B 和 H 只要 36.3 秒，B 和 C 要 54.8 秒。|B 和 H 只要三十六点三秒，B 和 C 要五十四点八秒。"),
        ("ask22", .82, "让房东再降一元，报 22,999 元。|让房东再降一元，报两万两千九百九十九元。"),
        ("return", .77, "B 和 C 重新入选，总月租 50,999 元。|B 和 C 重新入选，总月租五万零九百九十九元。"),
        ("notback", .32, "省下这一元，并没有找回那条超时的路线。"),
    ]),
    ("grid", "试算表", [
        ("grid", .86, "试算表里，每一格都按等待和报价重新选址。"),
        ("vertical", .50, "往下看，多等一秒，C 店落选。"),
        ("horizontal", .50, "再向左，少报一元，它又入选了。"),
        ("sensitivity", .39, "接近分界时，要去现场多测几次。"),
    ]),
    ("field", "实勘演练", [
        ("inspect", .78, "现在，做一遍实勘演练。"),
        ("form", .37, "核对等待和报价，再记下需要复测的入口。"),
        ("limit", .37, "这是等待 16 秒时，C 店入选的整元月租上限。|这是等待十六秒时，C 店入选的整元月租上限。"),
        ("rerun", .40, "应用记录，重新比较所有可行组合。"),
    ]),
    ("report", "决策报告", [
        ("report", .72, "打开决策报告，先看首选和备选。"),
        ("check", .38, "右边列出现场要核实的门禁、租约和订单。"),
        ("record", .80, "往下看，报价、等待和刚写的备注都在这里。"),
        ("download", .96, "下载报告，交给拓店团队逐项复核。"),
    ]),
    ("profiles", "三种业态", [
        ("tea", .82, "换成茶饮，目的地就换成商场和影院。"),
        ("store", .40, "便利店则关注回住宅小区的路线。"),
        ("cases", .38, "三个样板各自计算，不能拿条数比较市场大小。"),
    ]),
    ("online", "高德接入", [
        ("offline", .74, "这里只打开高德配置页，全程没有调用在线服务。"),
        ("amap", .40, "授权后，可用高德 MCP 核准商圈，|授权后，可用高德 M C P 核准商圈，"),
        ("web", .23, "再用步行服务核对直达和经店路线。"),
    ]),
    ("end", "签约之前", [
        ("meaning", .79, "一条路线，不能直接换算成客流或订单。"),
        ("end", .48, "签约前，先去早高峰走一遍，再谈这间铺。"),
    ]),
]


def build_voice() -> dict:
    WORK.mkdir(parents=True, exist_ok=True)
    voice = Dispatch("SAPI.SpVoice")
    token = next((v for v in voice.GetVoices() if "Huihui" in v.GetDescription()), None)
    if token is None:
        raise RuntimeError("缺少 Microsoft Huihui 中文语音，未生成音轨。")
    voice.Voice = token
    voice.Rate = 1
    parts, cues, chapters = [], {}, []
    sample = 0
    with tempfile.TemporaryDirectory(dir=WORK) as temp:
        for identifier, label, lines in CHAPTERS:
            chapters.append({"id": identifier, "title": label, "start": sample / RATE})
            for name, gap, line in lines:
                assert name not in cues
                text, spoken = line.split("|")[0], line.split("|")[-1]
                assert len(text) <= 36, text
                pause = np.zeros(round(gap * RATE), dtype="<i2")
                audio = speak(voice, spoken, Path(temp) / f"{name}.wav")
                parts.extend([pause, audio])
                sample += len(pause)
                start, stop = sample, sample + len(audio)
                cues[name] = {"text": text, "start": start / RATE, "end": stop / RATE}
                print(f"{start / RATE:6.2f}–{stop / RATE:6.2f}  {name:11} {text}")
                sample = stop
    # Leave a quiet tail, aligned with 25 fps. SRT and the burned-in track share
    # one timeline. Reserve a short reading interval after each sentence.
    total = int(np.ceil((sample / RATE + 1.65) * 25)) / 25
    parts.append(np.zeros(round(total * RATE) - sample, dtype="<i2"))
    result = {"duration": total, "chapters": chapters, "cues": cues}
    with wave.open(str(WORK / "voice.wav"), "wb") as audio:
        audio.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        audio.writeframes(np.concatenate(parts).tobytes())
    captions = []
    for index, cue in enumerate(cues.values(), 1):
        cue["show"] = max(0, cue["start"] - .055) if index > 1 else 0
        cue["hide"] = cue["end"] + .15 if index < len(cues) else total
        start, end = stamp(round(cue["show"] * RATE)), stamp(round(cue["hide"] * RATE))
        captions.append(f"{index}\n{start} --> {end}\n{cue['text']}\n\n")
    (WORK / "captions.srt").write_text("".join(captions), encoding="utf-8")
    (WORK / "timeline.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"旁白共 {len(cues)} 句，时长 {total:.2f} 秒")
    return result


if __name__ == "__main__":
    build_voice()
