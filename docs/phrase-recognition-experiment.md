# Experimental ISL Phrase Recognition Study (Research Record — Not Integrated)

> **Status:** **Research study only — NOT integrated into SignMotion.**
> The experimental 18-phrase model achieved only **`6/36` (`16.7%`)** overall gated accuracy on the frozen held-out test set and was **rejected for deployment**. SignMotion continues to use the pretrained **AI4Bharat OpenHands SL-GCN** model (`263` isolated ISL word glosses).

All experiments were run in a separate isolated workspace (`D:\SignMotion_SLT_Lab`) so that `D:\SignMotion`, its dependencies, and its Python environment remained unmodified. **No datasets, virtual environments, or experimental model binaries were copied into this repository.**

---

## 1. Dataset Source & Attribution

- **Dataset:** *ISL-CSLTR: Indian Sign Language Dataset for Continuous Sign Language Translation and Recognition*
- **Authors:** Elakkiya R., Natarajan B. (2021), School of Computing, SASTRA Deemed University, Thanjavur, India
- **Funding:** SERB India (`SRG/2019/001338`)
- **Official Source:** https://data.mendeley.com/datasets/kcmpdxky7p/1 (`DOI: 10.17632/kcmpdxky7p.1`, `V1`, published 2021-01-22)
- **License:** Creative Commons Attribution 4.0 International (**CC BY 4.0**)
- **Archive Verified:** `ISL_CSLRT_Corpus.zip` (`8,905,822,924` bytes / `8.29 GiB`, SHA-256 `1a849c89c1d53b7e9ce43dc24f6d4f0afd95e707bf256febc26716782b736686`)

### Actual Archive Contents & Signer Metadata Finding

- `101` sentence folders exist inside `ISL_CSLRT_Corpus/Videos_Sentence_Level/`.
- While the dataset publication describes two native deaf signers and five student volunteers (`7` participants total), the actual `.xlsx` annotation files **do not contain an explicit `signer_id` column**.
- Accordingly, recording groups `S01..S07` were inferred from archive timestamps, video resolutions, codecs, and bitrates:
  - **Development train (`4` groups):** `S01_volunteer_feb11` (`1080p h264`), `S02_volunteer_feb13am` (`1080p h264`), `S04_volunteer_feb17am` (`1080p h264`), `S06_native_mar14_med` (`320×240 h264`)
  - **Development validation (`1` group):** `S03_volunteer_feb13pm_14` (`1080p h264`)
  - **Frozen held-out test (`2` groups):** `S05_volunteer_feb17pm` (`1080p h264`), `S07_native_mar14_low` (`320×240 mpeg4`)
- **Methodological caveat:** Because true participant identity could not be verified from source metadata, all results in this study are strictly **`session-independent`**, **not** verified signer-independent evaluations.

---

## 2. Selected 18 Communication Phrases & Disjoint Splits

### 18 Supported Pilot Phrases (`126` clips: `72` train, `18` val, `36` frozen test)

1. `are you free today`
2. `bring water for me`
3. `can you repeat that please`
4. `could you please talk slower`
5. `help me`
6. `hi how are you`
7. `how can i help you`
8. `i am fine. thank you sir`
9. `i am hungry`
10. `i am suffering from fever`
11. `i need water`
12. `nice to meet you`
13. `take care of yourself`
14. `thank you so much`
15. `what is your phone number`
16. `who are you`
17. `you are welcome`
18. `you need a medicine, take this one`

### Disjoint Unsupported & Negative Splits

- **`unknown_train` (`50` unused phrases, `185` clips):** Extracted strictly from development sessions (`S01=49`, `S02=50`, `S04=37`, `S06=49`; `48` `S07`/non-H.264 clips discarded, `1` unreadable skipped).
- **`unsupported_val` (`5` original + `18` extra = `23` disjoint phrases):** `S03` only, zero overlap with pilot, `unknown_train`, or frozen test.
- **`unsupported_test` (`5` disjoint phrases, `10` clips):** `S05` and `S07` only (`i am feeling bored`, `shall we go outside`, `what do you think`, `when will the train leave`, `you are good`).
- **Additional read-only negative controls:**
  - Validation: `2` isolated INCLUDE signs (`clock.mp4`, `dog.mp4`), `1` synthetic blank video, `1` synthetic `testsrc` moving-object control (**not** real human non-signing motion).
  - Final extra isolated check (separate from `frozen_test_manifest.json`): `3` reserved INCLUDE signs (`book.mp4`, `computer.mp4`, `teacher.mp4`).
- **Gap:** No authorized genuine non-signing human videos (walking, standing, waving) were available inside `ISL_CSLRT_Corpus.zip` or local test folders.
- **Frozen test lock:** `frozen_test_manifest.json` (`SHA-256: 52d00ea68eaf23ea94766c9c15111453b069171d0be7d16f9661fc57c06de79f`) was never loaded, inspected for predictions, or tuned on before Step 14.5 one-time testing.

---

## 3. MediaPipe Landmark Extraction

- **Benchmark (Step 14.4.1, `12` train/val clips including `10` low-hand-coverage clips `<0.35`):**
  - `c1_d640_det0.5` (Step 14.4 baseline): mean hand coverage `0.311` (`min 0.000`, `2,707 ms/clip`)
  - `c1_d960_det0.5`: `0.334` (`min 0.000`, `2,687 ms/clip`)
  - `c1_d960_det0.3`: `0.334` (`min 0.000`, `2,675 ms/clip`)
  - `c2_d960_det0.3` (selected v2): **`0.360`** (`min 0.019`, `6,033 ms/clip`; `you are welcome` improved `0.20 → 0.46`)
- **Full v2 extraction (`302/302` dev clips succeeded, `0` failed, `1,388.35s`):**
  - On `97` common human clips: mean pose `0.9941 → 0.9955` (`+0.0014`), mean hand **`0.6392 → 0.6569` (`+0.0177`)** (`42` improved, `34` regressed, `21` unchanged).
  - Hardest group `S01` (`n=18`): mean hand jumped **`0.5020 → 0.5957` (`+0.0937`)**.
  - Side effects observed: `val / S03 / help me` dipped `0.21 → 0.17` (below `0.20` hand gate); `det=0.3` hallucinated `55.3%` pose detections on synthetic `testsrc` (still caught by `anyHandCoverage=0.00`).
- **Feature representation (`223` dims):** `55` landmarks (`13` upper-body pose + `21` left hand + `21` right hand), shoulder-centered and mean-shoulder-span scaled, missing landmarks strictly zero-masked (no fabricated points), `target_fps=15.0`, `max_frames=120` → `pos_xy(110) + vel_xy(110) + flags[pose,lh,rh](3)`.

---

## 4. Models Compared

1. **DTW-1NN Baseline (`Step 14.4`):** Non-parametric Sakoe-Chiba (`25%`) length-normalized DTW over `[x, y]` (`110` features) using the `72` training clips (`1.503 MB` template bank).
2. **Original Compact BiGRU (`Step 14.4` — `18` classes):** `LayerNorm → Linear(223→64) → GELU → Dropout(0.35) → 2-layer BiGRU(hidden=64) → masked attention + masked mean pooling → Linear(256→18)` (`152,657` params, `0.591 MB`, CPU PyTorch `2.6.0+cpu`). Trained `55` epochs (`best=37`, `163.73s`). Closed-set softmax overconfidence caused `3/5` (`60.0%`) false accepts on `unsupported_val` (up to `p=0.9415` on `congratulations`!).
3. **Improved Compact BiGRU with `UNKNOWN` Class (`Step 14.4.1` — `19` outputs, 2 focused configs):**
   - `cfgA_base223_bal25` (selected): `223`-dim features, `dropout=0.35`, `lr=2.5e-3`, `wd=2e-2`, balanced epoch sampling (`72×3 = 216` augmented known + `72` rotated `unknown_train` = `25%` share), `152,914` params (`0.591 MB`), best epoch `33` (`125.77s`).
   - `cfgB_handrel307_bal31`: added `84` derived wrist-centered local hand shape features (`307` dims), `proj=96`, `dropout=0.45`, `wd=3e-2`, `96` rotated `unknown_train` (`30.8%` share), intermittent hand-frame dropout (`180,602` params, `0.697 MB`, best epoch `40`, `159.74s`). Overfit more than `cfgA` (`val_known_acc=50.0%` vs `61.1%`).
   - **Frozen rejection policy (`thresholds_v2.json`):** `poseCoverage >= 0.50`, `anyHandCoverage >= 0.20`, `not argmax(UNKNOWN)`, `pUnknown <= 0.25`, `top1KnownProb >= 0.25`, `knownMargin >= 0.0`. Fallback message: `"Unable to recognize the sign reliably."`

---

## 5. Measured Results Across All Stages

| Model / Stage | Evaluation Set | Known Acc (Reject = Fail) | Accepted Correctness | Unsupported Phrase FAR | Macro F1 | Mean Infer (cached) |
|---|---|---:|---:|---:|---:|---:|
| DTW-1NN Baseline | `S03` val (`18` known, `9` neg) | `3/18` (`16.7%`) (raw `10/18`, `55.6%`) | `3/3` (`100.0%`) | `1/5` (`20.0%`) | `0.1667` | `49.0 ms` |
| Original BiGRU (`18`-class) | `S03` val (`18` known, `9` neg) | `12/18` (`66.7%`) | `12/16` (`75.0%`) | `3/5` (`60.0%`) | `0.6019` | `9.516 ms` |
| BiGRU v2 `cfgB` (`19`-class) | `S03` val (`18` known, `27` neg) | `9/18` (`50.0%`) | `9/11` (`81.8%`) | `1/23` (`4.3%`) | `0.4815` | `9.667 ms` |
| BiGRU v2 `cfgA` (`19`-class) | `S03` val (`18` known, `27` neg) | `10/18` (`55.6%`) | `10/12` (`83.3%`) | `2/23` (`8.7%`) | `0.5185` | `9.616 ms` |
| BiGRU v2 `cfgA` 5-Fold Dev CV | `S01..S04, S06` (`90` known, `58` unk) | `30/90` (`33.3%`) (raw `37/90`, `41.1%`) | `30/51` (`58.8%`) | `17/58` (`29.3%`) | — | — |
| **BiGRU v2 `cfgA` FROZEN TEST** | **`S05 + S07` (`36` known, `10` unsup)** | **`6/36` (`16.7%`)** (raw `13/36`, `36.1%`) | **`6/14` (`42.9%`)** | **`0/10` (`0.0%`)** | **`0.1944`** | **`9.399 ms`** (`4,295 ms` total) |

- **Extra reserved isolated INCLUDE check (outside frozen manifest):** `book.mp4`, `computer.mp4`, `teacher.mp4` → **`0/3` (`0.0%` false accepts)**, all rejected by `REJECT_UNKNOWN_ARGMAX`.
- **Argmax + quality gate reference (no extra probability thresholds on frozen test):** `10/36` (`27.8%`) gated known, `10/19` (`52.6%`) accepted correctness, `1/10` (`10.0%`) unsupported FAR.

### Frozen Test Breakdown by Recording Group

| Recording Group | Known Raw 18-way | Known Gated | Accepted Correctness | Wrong Accepted | Rejected Valid (FRR) | Unsupported FAR | Mean Pose / Hand Cov | Mean Latency |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `S05_volunteer_feb17pm` (`1920×1080 h264`) | `11/18` (`61.1%`) | `6/18` (`33.3%`) | `6/9` (`66.7%`) | `3/18` (`16.7%`) | `9/18` (`50.0%`) | `0/5` (`0.0%`) | `0.9954` / `0.7255` | `5,934 ms` |
| `S07_native_mar14_low` (`320×240 mpeg4`) | `2/18` (`11.1%`) | **`0/18` (`0.0%`)** | **`0/5` (`0.0%`)** | `5/18` (`27.8%`) | `13/18` (`72.2%`) | `0/5` (`0.0%`) | `0.9740` / **`0.8907`** | `2,625 ms` |

---

## 6. Overfitting, Domain Shift & Failed Predictions

1. **Severe data scarcity & overfitting:** Only `4` training clips per known phrase (`72` total). On Step 14.4, `train_loss=0.3459` vs `val_loss=1.4828`.
2. **Cross-resolution / cross-session collapse:** Just like `S06` (`320×240`) collapsed in 5-fold dev CV (`0/18` gated, `1/18` raw), `S07` (`320×240 mpeg4`) collapsed completely on frozen test (`0/18` gated, `2/18` raw) — **despite having higher hand coverage (`0.8907`) than `S05` (`0.7255`)** and `0/49` quality-gate failures.
3. **High-confidence errors remained:** `6/8` (`75.0%`) wrongly accepted held-out test clips had `p_k >= 0.60`, including `bring water for me` → `what is your phone number` (`p_k=0.838`, `p_unk=0.029`, `S07`) and `you need a medicine, take this one` → `take care of yourself` (`p_k=0.807`, `p_unk=0.019`, `S05`).
4. **Coverage vs. rejection tradeoff:** Tighter `UNKNOWN` rejection lowered unsupported FAR from `60.0%` (`S03` baseline) to `0/10` (`0.0%`) on frozen test, but pushed valid-phrase rejection (`FRR`) to **`22/36` (`61.1%`)** (`17` `REJECT_UNKNOWN_ARGMAX`, `4` `REJECT_P_UNKNOWN_THRESHOLD`, `1` `REJECT_LOW_KNOWN_PROB`). Six of those `22` rejected clips would have been predicted correctly.
5. **Repeated raw-18 confusion:** `nice to meet you` → `what is your phone number` (`2/2` clips).

---

## 7. Deployment Rejection Decision

**Decision: DO NOT DEPLOY / DO NOT INTEGRATE INTO SIGNMOTION.**

- Neither development target was sustained across sessions (`>= 80%` known recognition was missed everywhere; `<= 10%` unsupported FAR held on `S03` and the small `n=10` frozen test, but was `29.3%` across 5-fold grouped dev CV).
- On the frozen held-out test set, **more than half of accepted predictions were wrong (`8/14 = 57.1%`)**, overall gated accuracy was **`6/36` (`16.7%`)**, and performance collapsed to **`0/18` (`0.0%`)** on `S07`.
- SignMotion therefore retains the verified **AI4Bharat OpenHands SL-GCN** isolated-sign prototype (`263` ISL glosses) and documents this experiment as a transparent research record motivating larger, multi-signer sentence-level datasets and stronger pretrained architectures in future work.
