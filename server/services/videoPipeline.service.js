/**
 * Create a shared runner executing FFprobe validation, FFmpeg frame extraction,
 * motion detection, concurrency limiting, and request-abort handling.
 *
 * @param {{
 *   probeVideo: (filePath: string) => Promise<{ duration: number; resolution: { width: number; height: number }; frameRate: number; format: string }>;
 *   extractFrames: (filePath: string, opts: { signal?: AbortSignal }) => Promise<Buffer[]>;
 *   analyzeMotion: (input: {
 *     frames: Buffer[];
 *     width: number;
 *     height: number;
 *     duration: number;
 *     sampleFps: number;
 *     motionThreshold: number;
 *   }) => { framesAnalyzed: number; motionScore: number; motionTimeline: Array<{ timestamp: number; motionPercentage: number }> };
 *   limiter?: { acquire: () => () => void };
 *   analysisConfig: { width: number; height: number; sampleFps: number; motionThreshold: number };
 * }} deps
 */
export function createVideoAnalysisPipeline({
  probeVideo,
  extractFrames,
  analyzeMotion,
  limiter,
  analysisConfig,
}) {
  /**
   * @param {{ filePath: string; fileSize: number; req: import('express').Request; res: import('express').Response }} input
   */
  return async function runVideoAnalysis({ filePath, fileSize, req, res }) {
    const abortController = new AbortController();
    const onAbort = () => abortController.abort();
    const onClose = () => {
      if (!res.writableFinished) {
        abortController.abort();
      }
    };

    req.once('aborted', onAbort);
    res.once('close', onClose);

    let releaseSlot = null;
    try {
      releaseSlot = limiter ? limiter.acquire() : null;

      const metadata = await probeVideo(filePath);
      const frames = await extractFrames(filePath, { signal: abortController.signal });
      const analysis = analyzeMotion({
        frames,
        width: analysisConfig.width,
        height: analysisConfig.height,
        duration: metadata.duration,
        sampleFps: analysisConfig.sampleFps,
        motionThreshold: analysisConfig.motionThreshold,
      });

      return {
        duration: metadata.duration,
        fileSize,
        resolution: metadata.resolution,
        framesAnalyzed: analysis.framesAnalyzed,
        motionScore: analysis.motionScore,
        motionTimeline: analysis.motionTimeline,
      };
    } finally {
      req.off('aborted', onAbort);
      res.off('close', onClose);
      if (releaseSlot) {
        releaseSlot();
      }
    }
  };
}
