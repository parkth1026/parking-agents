# 第二意见：faster-whisper 本地转写

模式 B 的可选外部依赖。没有它，模式 B 退化为词表命中 + 外文 token 扫描。脚本在 `extras/asr-python/`，不依赖技能内置脚本的运行环境。

## 1. 安装（一次性）

1. Python 3.11+：`pip install faster-whisper av`
2. 模型（Hugging Face，标准库脚本多连接下载，断点续传）：
   ```bash
   python -I -X utf8 extras/asr-python/fetch_model.py <modelsDir> turbo       # 1.62 GB
   python -I -X utf8 extras/asr-python/fetch_model.py <modelsDir> large-v3    # 3.09 GB
   ```
3. 路径写进域文件 `asr` 节（见 `fix-asr.md` 第 5 节）。模型目录按模型名建子目录。

## 2. 命令

```bash
PY="C:/…/python.exe"; MODELS="G:/…/faster-whisper"; X=extras/asr-python
# 推荐：一键双路并排对照（读域文件 asr 节的 GPU/cudaDllDirs/funasr 配置，幂等复用缓存）
$PY -I -X utf8 $X/multi_compare.py --dir <bundle_dir> --out <compare.md>
# 仅合并已有第二意见 JSON：
$PY -I -X utf8 $X/multi_compare.py --dir <bundle_dir> --out <compare.md> --inputs "large-v3=a.json,paraformer=b.json"

# 单引擎分步命令：
# 解码（任意音频 → 16 kHz 单声道 PCM WAV）
$PY -I -X utf8 $X/decode_audio.py <audio.m4a> <audio16k.wav>
# 全片（后台跑）
$PY -I -X utf8 $X/asr_run.py <audio16k.wav> $MODELS/turbo <second.json> --device cpu --compute int8
# 可选 FunASR Paraformer-VAD（须在含 funasr 的 venv 中运行）
$FUNASR_PY -X utf8 $X/paraformer_vad_run.py <audio16k.wav> <ms_cache> <second-paraformer.json>
# 定向复核（清单由 asr-fix.mjs clips 生成）
$PY -I -X utf8 $X/recheck.py <audio16k.wav> $MODELS <clips.json> <recheck.md> --models large-v3 --names "会议录音，参会人：…"
```

- 脚本在 `-I`（隔离模式）下运行，自己补回 user site 以加载依赖。读下载件的脚本一律 `-I`。
- 双路互补（2026-12-08 实测，23 分钟录音）：GPU `large-v3`（141 s）擅长英文术语与专名（如 `scaling law`），CPU `Paraformer-VAD`（55 s）擅长中文短词纠错（唯一抓出「我们可以」被误转「我不可以」的语义反转与「具身」）；按段落并排对照比单路 `align.md` 噪音更低且不易漏错。
- 域文件 `asr` 节可配置结构化字段 `model`、`device`、`compute`、`cudaDllDirs`、`funasr: { python, modelsDir }`，由 `multi_compare.py` 自动读取并注入 `ASR_DLL_PATH`。
- GPU：ctranslate2 需 CUDA 12 运行库 + cuDNN 9。缺 `cublas64_12.dll` 时用环境变量 `ASR_DLL_PATH`（os.pathsep 分隔的目录）补 DLL 目录，否则退到 CPU。
- 联网下载模型前先确认出站可达；单连接被限速时脚本自动多连接。

## 3. 数据契约

全片输出 JSON，供 `asr-fix.mjs align` 读取：

```json
{ "offset": 0, "segments": [ { "start": 1.2, "end": 3.4, "text": "…", "words": [ { "w": "你", "s": 1.2, "e": 1.3, "p": 0.98 } ] } ] }
```

`offset` 是切片起点（秒），加到每个时间上。`words` 缺失时 align 退到分句级。

复核清单 `clips.json`：`[{"id","start","end","feishu","hint","note"}]`。

## 4. 实测（2026-11-30，CPU int8，27 分钟会议录音，Windows）

| 项目 | turbo | large-v3 |
| --- | --- | --- |
| 全片耗时 | 658 s（0.41 倍实时） | 2024 s（0.80 倍实时） |
| 全片差异片段（≥ 2 字） | 370 | 379 |
| 22 个正确术语在全片文本里的命中 | 18 | 18（与 turbo 各漏 1 个） |
| 短片段复核 | 约 4 s/条 | 约 15 s/条 |

结论：
1. 全片层面 turbo ≈ large-v3，默认用 turbo。
2. 两个模型的全片文本都只能当「另一种听法」。真正定错的是短片段复核 + 外部核实。
3. 全片文本里的术语拼写不可直接采信（Isaac → iSEC / PiSAC，FSD V15 → FLDV15）；术语提示变体明显更准，但结尾会幻觉。

## 5. 坑

1. 人名提示词 → 短片段结尾幻觉（视频结束语）。只跑 `none,hint` 两种变体，`recheck.py` 默认即此。
2. Windows 终端显示 UTF-8 为乱码是代码页问题，不代表文件损坏；判断编码用程序读字节，不用肉眼。
3. 30 秒窗口编码是固定开销：短片段再短也接近同一耗时，复核条数按需控制。
