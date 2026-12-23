import type {
  FileTreeNode,
  GitCommitFile,
  GitCommitInfo,
  GitDiffResult,
  GitStatusResult,
  ReadFileResult,
  RepoInfo,
  RepoMermaidItem,
} from '../../shared/types';

export const DEMO_REPO_ROOT = '__demo://task-pipeline-demo';

export const DEMO_REPO_INFO: RepoInfo = {
  rootPath: DEMO_REPO_ROOT,
  name: 'task-pipeline-demo (Built-in Sample)',
  isGitRepo: true,
  branch: 'feat/adaptive-backoff',
  isDemo: true,
};

const DEMO_FILES: Record<string, string> = {
  'src/job_scheduler.h': `#ifndef JOB_SCHEDULER_H
#define JOB_SCHEDULER_H

#include <stdint.h>
#include <stdbool.h>

#define MAX_QUEUE_SLOTS 64
#define WARMUP_WINDOW 4
#define MAX_RETRY_LIMIT 5

typedef enum {
    STATE_IDLE = 0,
    STATE_FETCH_JOB,
    STATE_VALIDATE_JOB,
    STATE_EXECUTE_JOB,
    STATE_COMMIT_RESULT,
    STATE_RETRY_BACKOFF
} JobState;

typedef struct {
    JobState state;
    float avg_latency_ms;
    int active_slot;
    uint32_t retry_count;
    bool healthy;
} SchedulerContext;

int scheduler_step_state_machine(SchedulerContext *ctx, const float *scores, int len);
float select_best_job_score(const float *scores, int len, float min_score);

#endif /* JOB_SCHEDULER_H */
`,

  'src/job_scheduler.c': `#include "job_scheduler.h"
#include <math.h>

static float compute_baseline_score(const float *scores, int peak_idx, int len) {
    float sum = 0.0f;
    int count = 0;

    for (int i = peak_idx - 8; i <= peak_idx + 8; i++) {
        if (i < 0 || i >= len) {
            continue;
        }
        if (i >= peak_idx - WARMUP_WINDOW && i <= peak_idx + WARMUP_WINDOW) {
            continue;
        }
        sum += scores[i];
        count++;
    }

    if (count == 0) {
        return 1.0f;
    }
    return sum / (float)count;
}

float select_best_job_score(const float *scores, int len, float min_score) {
    if (scores == 0 || len <= WARMUP_WINDOW) {
        return -1.0f;
    }

    int best_slot = -1;
    float best_val = 0.0f;

    for (int slot = 1; slot < len; slot++) {
        float priority = scores[slot];
        if (priority > best_val) {
            best_val = priority;
            best_slot = slot;
        }
    }

    if (best_slot < 0) {
        return -1.0f;
    }

    float baseline = compute_baseline_score(scores, best_slot, len);
    float gain_ratio = 10.0f * log10f((best_val + 1e-6f) / (baseline + 1e-6f));

    if (gain_ratio < min_score) {
        return -1.0f;
    }

    float weight_scale = 0.25f;
    return (float)best_slot * weight_scale;
}

int scheduler_step_state_machine(SchedulerContext *ctx, const float *scores, int len) {
    if (ctx == 0) {
        return -1;
    }

    switch (ctx->state) {
        case STATE_IDLE:
            ctx->healthy = true;
            ctx->state = STATE_FETCH_JOB;
            break;

        case STATE_FETCH_JOB:
            if (len < MAX_QUEUE_SLOTS) {
                ctx->retry_count++;
                ctx->state = STATE_RETRY_BACKOFF;
            } else {
                ctx->state = STATE_VALIDATE_JOB;
            }
            break;

        case STATE_VALIDATE_JOB:
            ctx->state = STATE_EXECUTE_JOB;
            break;

        case STATE_EXECUTE_JOB: {
            float score = select_best_job_score(scores, len, 6.5f);
            if (score > 0.0f) {
                ctx->avg_latency_ms = score;
                ctx->healthy = true;
                ctx->state = STATE_COMMIT_RESULT;
            } else {
                ctx->retry_count++;
                ctx->healthy = false;
                ctx->state = STATE_RETRY_BACKOFF;
            }
            break;
        }

        case STATE_COMMIT_RESULT:
            ctx->retry_count = 0;
            ctx->state = STATE_FETCH_JOB;
            break;

        case STATE_RETRY_BACKOFF:
            if (ctx->retry_count > MAX_RETRY_LIMIT) {
                ctx->avg_latency_ms = 0.0f;
                ctx->state = STATE_IDLE;
            } else {
                ctx->state = STATE_FETCH_JOB;
            }
            break;

        default:
            ctx->state = STATE_IDLE;
            return -2;
    }

    return 0;
}
`,

  'scripts/metrics_analyzer.py': `"""Latency and throughput analyzer for task pipeline logs."""
from dataclasses import dataclass
from typing import List, Optional


@dataclass
class JobMetric:
    timestamp_ms: int
    latency_ms: float
    quality_score: float
    ok: bool


class MetricsAnalyzer:
    def __init__(self, min_quality: float = 10.0) -> None:
        self.min_quality = min_quality
        self.accepted: List[JobMetric] = []

    def filter_metric(self, sample: JobMetric) -> Optional[float]:
        if not sample.ok:
            return None

        if sample.quality_score < self.min_quality:
            return None
        elif sample.latency_ms <= 0.5 or sample.latency_ms > 5000.0:
            return None
        else:
            self.accepted.append(sample)
            return sample.latency_ms

    def compute_median_latency(self, samples: List[JobMetric]) -> float:
        valid_latencies: List[float] = []

        for sample in samples:
            filtered = self.filter_metric(sample)
            if filtered is not None:
                valid_latencies.append(filtered)

        try:
            if len(valid_latencies) == 0:
                raise ValueError("No valid job metrics in window")
            valid_latencies.sort()
            mid = len(valid_latencies) // 2
            return valid_latencies[mid]
        except ValueError:
            return -1.0
`,

  'docs/architecture.md': `# Task Pipeline Architecture

This architecture diagram maps directly to \`src/job_scheduler.c\` and \`scripts/metrics_analyzer.py\`.

## Scheduler State Machine

\`\`\`mermaid
flowchart TD
    S0(["STATE_IDLE"]) --> S1["STATE_FETCH_JOB"]
    S1 -->|"len >= MAX_QUEUE_SLOTS"| S2["STATE_VALIDATE_JOB"]
    S1 -->|"queue short"| S5["STATE_RETRY_BACKOFF"]
    S2 --> S3["STATE_EXECUTE_JOB / select_best_job_score"]
    S3 -->|"score > 0"| S4["STATE_COMMIT_RESULT"]
    S3 -->|"low score"| S5
    S4 --> S1
    S5 -->|"retry > limit"| S0
    S5 -->|"retry"| S1
\`\`\`

## Metrics Filtering Flow

\`\`\`mermaid
flowchart LR
    A["compute_median_latency"] --> B["filter_metric"]
    B -->|"Quality & bounds OK"| C["Median Window Output"]
    B -->|"Rejected"| D["Drop Sample"]
\`\`\`
`,

  'docs/state_machine.mmd': `flowchart TD
    IDLE["STATE_IDLE"] --> FETCH["STATE_FETCH_JOB"]
    FETCH --> VALIDATE["STATE_VALIDATE_JOB"]
    VALIDATE --> EXEC["STATE_EXECUTE_JOB"]
    EXEC --> BASE["compute_baseline_score"]
    BASE --> SELECT["select_best_job_score"]
    SELECT --> COMMIT["STATE_COMMIT_RESULT"]
    SELECT --> BACKOFF["STATE_RETRY_BACKOFF"]
    BACKOFF --> IDLE
`,
};

const DEMO_DIFFS: Record<string, string> = {
  'src/job_scheduler.c': `diff --git a/src/job_scheduler.c b/src/job_scheduler.c
index 82a10f2..d9c41b1 100644
--- a/src/job_scheduler.c
+++ b/src/job_scheduler.c
@@ -26,12 +26,14 @@ float select_best_job_score(const float *scores, int len, float min_score) {
     int best_slot = -1;
     float best_val = 0.0f;
 
-    for (int slot = 0; slot < len; slot++) {
+    for (int slot = 1; slot < len; slot++) {
         float priority = scores[slot];
         if (priority > best_val) {
             best_val = priority;
             best_slot = slot;
         }
     }
 
     if (best_slot < 0) {
@@ -43,7 +45,7 @@ float select_best_job_score(const float *scores, int len, float min_score) {
     float baseline = compute_baseline_score(scores, best_slot, len);
     float gain_ratio = 10.0f * log10f((best_val + 1e-6f) / (baseline + 1e-6f));
 
-    if (gain_ratio < 4.0f) {
+    if (gain_ratio < min_score) {
         return -1.0f;
     }
 
@@ -76,7 +78,7 @@ int scheduler_step_state_machine(SchedulerContext *ctx, const float *scores, int
         case STATE_EXECUTE_JOB: {
-            float score = select_best_job_score(scores, len, 4.0f);
+            float score = select_best_job_score(scores, len, 6.5f);
             if (score > 0.0f) {
                 ctx->avg_latency_ms = score;
                 ctx->healthy = true;
`,
  'scripts/metrics_analyzer.py': `diff --git a/scripts/metrics_analyzer.py b/scripts/metrics_analyzer.py
index 41c92a0..f04be98 100644
--- a/scripts/metrics_analyzer.py
+++ b/scripts/metrics_analyzer.py
@@ -20,7 +20,7 @@ class MetricsAnalyzer:
         if sample.quality_score < self.min_quality:
             return None
-        elif sample.latency_ms <= 0.0 or sample.latency_ms > 10000.0:
+        elif sample.latency_ms <= 0.5 or sample.latency_ms > 5000.0:
             return None
         else:
             self.accepted.append(sample)
`,
};

export const DEMO_FILE_TREE: FileTreeNode[] = [
  {
    name: 'docs',
    relPath: 'docs',
    type: 'directory',
    children: [
      { name: 'architecture.md', relPath: 'docs/architecture.md', type: 'file', ext: '.md' },
      { name: 'state_machine.mmd', relPath: 'docs/state_machine.mmd', type: 'file', ext: '.mmd' },
    ],
  },
  {
    name: 'scripts',
    relPath: 'scripts',
    type: 'directory',
    children: [
      {
        name: 'metrics_analyzer.py',
        relPath: 'scripts/metrics_analyzer.py',
        type: 'file',
        ext: '.py',
      },
    ],
  },
  {
    name: 'src',
    relPath: 'src',
    type: 'directory',
    children: [
      { name: 'job_scheduler.c', relPath: 'src/job_scheduler.c', type: 'file', ext: '.c' },
      { name: 'job_scheduler.h', relPath: 'src/job_scheduler.h', type: 'file', ext: '.h' },
    ],
  },
];

export const DEMO_GIT_STATUS: GitStatusResult = {
  isGitRepo: true,
  branch: 'feat/adaptive-backoff',
  ahead: 1,
  behind: 0,
  changes: [
    {
      relPath: 'src/job_scheduler.c',
      indexStatus: ' ',
      workTreeStatus: 'M',
      statusLabel: 'M',
      staged: false,
      unstaged: true,
    },
    {
      relPath: 'scripts/metrics_analyzer.py',
      indexStatus: ' ',
      workTreeStatus: 'M',
      statusLabel: 'M',
      staged: false,
      unstaged: true,
    },
  ],
};

export const DEMO_GIT_LOG: GitCommitInfo[] = [
  {
    hash: 'a94f3c1e7b2d8015',
    shortHash: 'a94f3c1',
    subject: 'feat(scheduler): add adaptive priority score gate & retry backoff',
    author: 'AI Coding Agent',
    relativeDate: '6 minutes ago',
  },
  {
    hash: '5b1e90d4c83a1120',
    shortHash: '5b1e90d',
    subject: 'docs: add pipeline state machine Mermaid diagrams',
    author: 'Maintainer',
    relativeDate: '2 hours ago',
  },
];

export function readDemoFile(relPath: string): ReadFileResult {
  const content = DEMO_FILES[relPath] ?? '';
  return {
    relPath,
    content,
    size: content.length,
    isBinary: false,
    truncated: false,
    lineCount: content ? content.split('\n').length : 1,
    encoding: 'UTF-8',
    eol: 'LF',
  };
}

export function getDemoMermaidItems(): RepoMermaidItem[] {
  return [
    {
      id: 'docs/architecture.md#block-1',
      relPath: 'docs/architecture.md',
      title: 'Scheduler State Machine',
      sourceKind: 'md',
      startLine: 8,
      code: `flowchart TD
    S0(["STATE_IDLE"]) --> S1["STATE_FETCH_JOB"]
    S1 -->|"len >= MAX_QUEUE_SLOTS"| S2["STATE_VALIDATE_JOB"]
    S1 -->|"queue short"| S5["STATE_RETRY_BACKOFF"]
    S2 --> S3["STATE_EXECUTE_JOB / select_best_job_score"]
    S3 -->|"score > 0"| S4["STATE_COMMIT_RESULT"]
    S3 -->|"low score"| S5
    S4 --> S1
    S5 -->|"retry > limit"| S0
    S5 -->|"retry"| S1`,
    },
    {
      id: 'docs/architecture.md#block-2',
      relPath: 'docs/architecture.md',
      title: 'Metrics Filtering Flow',
      sourceKind: 'md',
      startLine: 24,
      code: `flowchart LR
    A["compute_median_latency"] --> B["filter_metric"]
    B -->|"Quality & bounds OK"| C["Median Window Output"]
    B -->|"Rejected"| D["Drop Sample"]`,
    },
    {
      id: 'docs/state_machine.mmd',
      relPath: 'docs/state_machine.mmd',
      title: 'state_machine.mmd',
      sourceKind: 'mmd',
      startLine: 1,
      code: DEMO_FILES['docs/state_machine.mmd'],
    },
  ];
}

export function getDemoDiff(relPath: string): GitDiffResult {
  return {
    relPath,
    diffText: DEMO_DIFFS[relPath] ?? '',
    mode: 'head',
  };
}

export function getDemoCommitFiles(commitHash: string): GitCommitFile[] {
  if (commitHash === 'a94f3c1e7b2d8015') {
    return [
      { relPath: 'src/job_scheduler.c', status: 'M' },
      { relPath: 'scripts/metrics_analyzer.py', status: 'M' },
    ];
  }
  return [
    { relPath: 'docs/architecture.md', status: 'A' },
    { relPath: 'docs/state_machine.mmd', status: 'A' },
  ];
}
