"""
Reproducible benchmark, profiling, and accuracy evaluation harness for SignMotion
using AI4Bharat/OpenHands SL-GCN (INCLUDE-263).

Outputs contain relative dataset identifiers only (no absolute local paths or raw media).
"""

from __future__ import annotations

import os
import tempfile

os.environ.setdefault("MPLCONFIGDIR", tempfile.gettempdir())
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
os.environ.setdefault("GLOG_minloglevel", "2")
os.environ.setdefault("ABSL_MIN_LOG_LEVEL", "2")

import argparse  # noqa: E402
import csv  # noqa: E402
import json  # noqa: E402
import re  # noqa: E402
import subprocess  # noqa: E402
import sys  # noqa: E402
import time  # noqa: E402
from pathlib import Path  # noqa: E402

WORKSPACE_ROOT = Path(__file__).resolve().parents[2]
if str(WORKSPACE_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKSPACE_ROOT))

from recognition.src.recognizer import RecognitionThresholds, SignLanguageRecognizer  # noqa: E402
from recognition.src.video_reader import VideoValidationError  # noqa: E402


def normalize_for_match(label: str | None) -> str:
    """Normalize case and internal whitespace for train/test CSV label comparison."""
    if not label:
        return ""
    return re.sub(r"\s+", "", label).lower()


def compute_summary_metrics(rows: list[dict[str, object]]) -> dict[str, object]:
    """Compute aggregate accuracy, acceptance, coverage, and timing statistics."""
    n = len(rows)
    if n == 0:
        return {"testedCount": 0}

    top1_recognized_correct = sum(1 for r in rows if r["acceptedMatched"])
    raw_top1_correct = sum(1 for r in rows if r["top1Matched"])
    top5_correct = sum(1 for r in rows if r["top5Matched"])
    accepted_rows = [r for r in rows if r["status"] == "recognized"]
    accepted_count = len(accepted_rows)
    accepted_correct = sum(1 for r in accepted_rows if r["acceptedMatched"])
    incorrect_count = sum(1 for r in accepted_rows if not r["acceptedMatched"])
    rejected_count = n - accepted_count

    times = [float(r["processingTimeMs"]) for r in rows]
    decode_ms = [float(r["decodeMs"]) for r in rows]
    extract_ms = [float(r["landmarkExtractionMs"]) for r in rows]
    prep_ms = [float(r["preprocessingMs"]) for r in rows]
    inf_ms = [float(r["modelInferenceMs"]) for r in rows]
    pose_covs = [float(r["poseCoverage"]) for r in rows]
    hand_covs = [float(r["anyHandCoverage"]) for r in rows]
    usable_covs = [float(r["usableFrameRatio"]) for r in rows]

    return {
        "testedCount": n,
        "top1CorrectCount": top1_recognized_correct,
        "top1Accuracy": round(top1_recognized_correct / n, 4),
        "rawTop1CorrectCount": raw_top1_correct,
        "rawTop1Accuracy": round(raw_top1_correct / n, 4),
        "top5CorrectCount": top5_correct,
        "top5Accuracy": round(top5_correct / n, 4),
        "acceptedCount": accepted_count,
        "acceptanceRate": round(accepted_count / n, 4),
        "acceptedCorrectCount": accepted_correct,
        "accuracyAmongAccepted": (
            round(accepted_correct / accepted_count, 4) if accepted_count > 0 else None
        ),
        "incorrectCount": incorrect_count,
        "rejectedCount": rejected_count,
        "meanPoseCoverage": round(sum(pose_covs) / n, 4),
        "meanAnyHandCoverage": round(sum(hand_covs) / n, 4),
        "meanUsableFrameRatio": round(sum(usable_covs) / n, 4),
        "meanProcessingTimeMs": round(sum(times) / n, 2),
        "minProcessingTimeMs": round(min(times), 2),
        "maxProcessingTimeMs": round(max(times), 2),
        "meanStageTimingsMs": {
            "decodeMs": round(sum(decode_ms) / n, 2),
            "landmarkExtractionMs": round(sum(extract_ms) / n, 2),
            "preprocessingMs": round(sum(prep_ms) / n, 2),
            "modelInferenceMs": round(sum(inf_ms) / n, 2),
        },
    }


def measure_cold_startup_ms(config_path: str | None = None) -> dict[str, float]:
    """Measure fresh Python subprocess import + weights + MediaPipe cold-start latency."""
    probe_code = (
        "import time; t0=time.perf_counter(); "
        "from recognition.src.recognizer import SignLanguageRecognizer; "
        "t_imp=time.perf_counter(); "
        "r=SignLanguageRecognizer(); "
        "t_ready=time.perf_counter(); "
        "import json; "
        "print(json.dumps({'importMs': round((t_imp-t0)*1000, 2), 'recognizerInitMs': round((t_ready-t_imp)*1000, 2), 'totalStartupMs': round((t_ready-t0)*1000, 2)}))"
    )
    proc = subprocess.run(
        [sys.executable, "-c", probe_code],
        cwd=str(WORKSPACE_ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    lines = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    return json.loads(lines[-1])


def evaluate_configuration(
    manifest_items: list[dict[str, object]],
    *,
    model_complexity: int,
    max_dimension: int,
    confidence_threshold: float = 0.40,
) -> dict[str, object]:
    """Evaluate a configuration across all manifest clips cleanly."""
    t_init0 = time.perf_counter()
    thresholds = RecognitionThresholds(min_confidence_threshold=confidence_threshold)
    recognizer = SignLanguageRecognizer(
        thresholds=thresholds,
        model_complexity=model_complexity,
        max_dimension=max_dimension,
    )
    warm_init_ms = round((time.perf_counter() - t_init0) * 1000.0, 2)

    rows: list[dict[str, object]] = []
    for idx, item in enumerate(manifest_items, start=1):
        clip_rel = str(item["localPath"])
        clip_path = (WORKSPACE_ROOT / clip_rel).resolve()
        expected = str(item["expected"])
        exp_norm = normalize_for_match(expected)

        res = recognizer.recognize_video(clip_path).to_dict()
        top5 = res["topPredictions"]
        top1_label = top5[0]["label"] if top5 else None
        top1_matched = normalize_for_match(top1_label) == exp_norm
        top5_matched = any(normalize_for_match(c["label"]) == exp_norm for c in top5)
        accepted_matched = (
            res["recognitionStatus"] == "recognized"
            and normalize_for_match(res["predictedSign"]) == exp_norm
        )

        if res["recognitionStatus"] == "recognized":
            outcome = "correct" if accepted_matched else "incorrect"
        else:
            outcome = "rejected"

        cov = res["detectionCoverage"]
        stages = res["stageTimingsMs"]
        rows.append(
            {
                "config": f"mc={model_complexity}_dim={max_dimension}",
                "modelComplexity": model_complexity,
                "maxDimension": max_dimension,
                "batch": item.get("batch", "unknown"),
                "datasetPath": str(item["filePath"]),
                "expected": expected,
                "status": res["recognitionStatus"],
                "predictedSign": res["predictedSign"],
                "top1Candidate": top1_label,
                "score": res["predictionScore"],
                "outcome": outcome,
                "acceptedMatched": accepted_matched,
                "top1Matched": top1_matched,
                "top5Matched": top5_matched,
                "top5": [f"{c['label']}:{c['score']:.4f}" for c in top5],
                "framesProcessed": res["framesProcessed"],
                "fps": res["videoMetadata"]["fps"],
                "durationSeconds": res["videoMetadata"]["durationSeconds"],
                "poseCoverage": cov["poseCoverage"],
                "anyHandCoverage": cov["anyHandCoverage"],
                "usableFrameRatio": cov["usableFrameRatio"],
                "processingTimeMs": res["processingTimeMs"],
                "decodeMs": stages["decodeMs"],
                "landmarkExtractionMs": stages["landmarkExtractionMs"],
                "preprocessingMs": stages["preprocessingMs"],
                "modelInferenceMs": stages["modelInferenceMs"],
            }
        )
        print(
            f"  [{model_complexity}:{max_dimension}] {idx}/{len(manifest_items)} "
            f"exp={expected} pred={res['predictedSign']} status={res['recognitionStatus']} "
            f"outcome={outcome} ms={res['processingTimeMs']}",
            flush=True,
        )

    return {
        "configuration": {
            "modelComplexity": model_complexity,
            "maxDimension": max_dimension,
            "confidenceThreshold": confidence_threshold,
            "recognizerInitMs": warm_init_ms,
        },
        "summaryAll": compute_summary_metrics(rows),
        "summaryExpandedOnly": compute_summary_metrics(
            [r for r in rows if r["batch"] == "step11_4_expanded"]
        ),
        "clips": rows,
    }


def evaluate_unknown_inputs(
    unknown_items: list[dict[str, object]],
    *,
    model_complexity: int = 2,
    max_dimension: int = 960,
    confidence_threshold: float = 0.40,
) -> dict[str, object]:
    """Evaluate non-signing and unsupported-sign inputs to measure false acceptance rate."""
    thresholds = RecognitionThresholds(min_confidence_threshold=confidence_threshold)
    recognizer = SignLanguageRecognizer(
        thresholds=thresholds,
        model_complexity=model_complexity,
        max_dimension=max_dimension,
    )

    rows: list[dict[str, object]] = []
    false_accepts = 0
    for item in unknown_items:
        clip_path = (WORKSPACE_ROOT / str(item["localPath"])).resolve()
        category = str(item["category"])
        source = str(item["source"])
        try:
            res = recognizer.recognize_video(clip_path).to_dict()
            is_false_accept = res["recognitionStatus"] == "recognized"
            if is_false_accept:
                false_accepts += 1
            top5 = res["topPredictions"]
            rows.append(
                {
                    "id": item["id"],
                    "category": category,
                    "source": source,
                    "groundTruth": item.get("groundTruth"),
                    "status": res["recognitionStatus"],
                    "predictedSign": res["predictedSign"],
                    "score": res["predictionScore"],
                    "topCandidate": top5[0]["label"] if top5 else None,
                    "top5": [f"{c['label']}:{c['score']:.4f}" for c in top5],
                    "falseAccepted": is_false_accept,
                    "framesProcessed": res["framesProcessed"],
                    "poseCoverage": res["detectionCoverage"]["poseCoverage"],
                    "anyHandCoverage": res["detectionCoverage"]["anyHandCoverage"],
                    "processingTimeMs": res["processingTimeMs"],
                }
            )
        except VideoValidationError as exc:
            rows.append(
                {
                    "id": item["id"],
                    "category": category,
                    "source": source,
                    "groundTruth": item.get("groundTruth"),
                    "status": "validation_error",
                    "predictedSign": None,
                    "score": None,
                    "topCandidate": None,
                    "top5": [],
                    "falseAccepted": False,
                    "framesProcessed": 0,
                    "poseCoverage": 0.0,
                    "anyHandCoverage": 0.0,
                    "processingTimeMs": 0.0,
                    "error": str(exc),
                }
            )

    n = len(rows)
    return {
        "testedCount": n,
        "falseAcceptedCount": false_accepts,
        "falseAcceptanceRate": round(false_accepts / n, 4) if n > 0 else 0.0,
        "rejectedCount": n - false_accepts,
        "cases": rows,
    }


def write_results_csv(csv_path: Path, config_runs: list[dict[str, object]]) -> None:
    """Write per-clip evaluation rows across benchmarked configurations to CSV."""
    fieldnames = [
        "config",
        "modelComplexity",
        "maxDimension",
        "batch",
        "datasetPath",
        "expected",
        "status",
        "predictedSign",
        "top1Candidate",
        "score",
        "outcome",
        "acceptedMatched",
        "top1Matched",
        "top5Matched",
        "framesProcessed",
        "fps",
        "durationSeconds",
        "poseCoverage",
        "anyHandCoverage",
        "usableFrameRatio",
        "processingTimeMs",
        "decodeMs",
        "landmarkExtractionMs",
        "preprocessingMs",
        "modelInferenceMs",
    ]
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with open(csv_path, "w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        for run in config_runs:
            for row in run["clips"]:
                writer.writerow({k: row[k] for k in fieldnames})


def parse_config_spec(spec: str) -> tuple[int, int]:
    parts = spec.split(":")
    if len(parts) != 2:
        raise ValueError(f"Config spec must be '<complexity>:<max_dimension>', got {spec!r}")
    return int(parts[0]), int(parts[1])


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Evaluate SignMotion SL-GCN recognition.")
    parser.add_argument(
        "--dataset-manifest",
        required=True,
        help="Path to JSON manifest of labelled dataset clips.",
    )
    parser.add_argument(
        "--unknown-manifest",
        default=None,
        help="Optional JSON manifest of non-signing / unsupported clips.",
    )
    parser.add_argument(
        "--configs",
        nargs="+",
        default=["2:960", "1:960", "1:640"],
        help="Configuration specs as '<model_complexity>:<max_dimension>'.",
    )
    parser.add_argument(
        "--confidence-threshold",
        type=float,
        default=0.40,
    )
    parser.add_argument(
        "--output-json",
        default="recognition/evaluation/results.json",
    )
    parser.add_argument(
        "--output-csv",
        default="recognition/evaluation/results.csv",
    )
    args = parser.parse_args(argv)

    manifest_items = json.loads(Path(args.dataset_manifest).read_text(encoding="utf-8"))
    cold_startup = measure_cold_startup_ms()

    config_runs = []
    for spec in args.configs:
        mc, dim = parse_config_spec(spec)
        run = evaluate_configuration(
            manifest_items,
            model_complexity=mc,
            max_dimension=dim,
            confidence_threshold=args.confidence_threshold,
        )
        config_runs.append(run)
        s_all = run["summaryAll"]
        print(
            f"CONFIG {spec} | N={s_all['testedCount']} | "
            f"top1={s_all['top1Accuracy']} | top5={s_all['top5Accuracy']} | "
            f"acc_rate={s_all['acceptanceRate']} | accepted_acc={s_all['accuracyAmongAccepted']} | "
            f"avg_ms={s_all['meanProcessingTimeMs']} max_ms={s_all['maxProcessingTimeMs']}",
            flush=True,
        )

    unknown_eval = None
    if args.unknown_manifest:
        unk_items = json.loads(Path(args.unknown_manifest).read_text(encoding="utf-8"))
        unknown_eval = evaluate_unknown_inputs(
            unk_items,
            model_complexity=2,
            max_dimension=960,
            confidence_threshold=args.confidence_threshold,
        )
        print(
            f"UNKNOWN | N={unknown_eval['testedCount']} | "
            f"false_accepts={unknown_eval['falseAcceptedCount']} "
            f"rate={unknown_eval['falseAcceptanceRate']}",
            flush=True,
        )

    out_payload = {
        "coldStartupMs": cold_startup,
        "datasetRuns": config_runs,
        "unknownEvaluation": unknown_eval,
    }
    out_json = Path(args.output_json)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(out_payload, indent=2), encoding="utf-8")
    write_results_csv(Path(args.output_csv), config_runs)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
