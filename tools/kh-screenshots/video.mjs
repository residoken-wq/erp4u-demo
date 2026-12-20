import { spawnSync } from 'node:child_process';
import { copyFile, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { copyFile as copyFileAsync, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const MAX_VIDEO_SECONDS = 30;
/** Giới hạn khi có intro/ending thương hiệu (nội dung ≤ 30s + thẻ thương hiệu). */
export const MAX_BRANDED_VIDEO_SECONDS = 60;
export const TARGET_VIDEO_SECONDS = 26;

/**
 * Compute playback speedup factor so a video exceeding maxSeconds is compressed
 * below maxSeconds (targeting targetSeconds for safety margin).
 */
export function computeVideoSpeedup(
    durationSeconds,
    { maxSeconds = MAX_VIDEO_SECONDS, targetSeconds = TARGET_VIDEO_SECONDS } = {},
) {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new Error(`Thời lượng video không hợp lệ: ${durationSeconds}`);
    }
    if (!Number.isFinite(maxSeconds) || maxSeconds <= 0 || maxSeconds > MAX_BRANDED_VIDEO_SECONDS) {
        throw new Error(`Giới hạn video tối đa phải nằm trong (0, ${MAX_BRANDED_VIDEO_SECONDS}] giây.`);
    }
    if (durationSeconds <= maxSeconds) {
        return {
            needsSpeedup: false,
            speed: 1,
            estimatedDuration: Number(durationSeconds.toFixed(2)),
            withinLimit: true,
        };
    }
    const safeTarget = Math.min(targetSeconds, maxSeconds - 1);
    const speed = Number((durationSeconds / safeTarget).toFixed(3));
    const estimatedDuration = Number((durationSeconds / speed).toFixed(2));
    return {
        needsSpeedup: true,
        speed,
        estimatedDuration,
        withinLimit: estimatedDuration <= maxSeconds,
    };
}

export function computeItsscale(speed) {
    if (!Number.isFinite(speed) || speed <= 0) {
        throw new Error(`Hệ số tốc độ không hợp lệ: ${speed}`);
    }
    return Number((1 / speed).toFixed(4));
}

/**
 * Parse ffmpeg stderr `Duration: HH:MM:SS.xx` into seconds.
 */
export function parseFfmpegDuration(text) {
    if (!text) return null;
    const match = String(text).match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    return Number((hours * 3600 + minutes * 60 + seconds).toFixed(2));
}

export function findFfmpegExecutable() {
    if (process.platform === 'win32') {
        const cacheDir = join(homedir(), 'AppData', 'Local', 'ms-playwright');
        if (existsSync(cacheDir)) {
            const dirs = readdirSync(cacheDir, { withFileTypes: true })
                .filter(d => d.isDirectory() && d.name.startsWith('ffmpeg-'))
                .map(d => d.name)
                .sort()
                .reverse();
            for (const dir of dirs) {
                for (const bin of ['ffmpeg-win64.exe', 'ffmpeg.exe']) {
                    const candidate = join(cacheDir, dir, bin);
                    if (existsSync(candidate)) return candidate;
                }
            }
        }
    }
    const probe = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', timeout: 5_000 });
    if (!probe.error && probe.status === 0) return 'ffmpeg';
    return null;
}

export function getVideoDurationSeconds(filePath, ffmpegBin = findFfmpegExecutable()) {
    if (!ffmpegBin || !existsSync(filePath)) return null;
    const result = spawnSync(ffmpegBin, ['-i', filePath], { encoding: 'utf8', timeout: 15_000 });
    return parseFfmpegDuration(result.stderr || result.stdout);
}

/**
 * Finalize a recorded Playwright webm video at outputPath, enforcing < 30s.
 * If longer than maxSeconds and ffmpeg is available, speeds it up via setpts.
 */
export async function finalizeVideo(
    rawVideoPath,
    outputPath,
    { maxSeconds = MAX_VIDEO_SECONDS, targetSeconds = TARGET_VIDEO_SECONDS } = {},
) {
    await mkdir(dirname(outputPath), { recursive: true });
    const ffmpegBin = findFfmpegExecutable();
    const duration = getVideoDurationSeconds(rawVideoPath, ffmpegBin);

    if (duration === null) {
        await copyFileAsync(rawVideoPath, outputPath);
        return { duration: null, originalDuration: null, speed: 1, warning: 'duration-unknown' };
    }

    const plan = computeVideoSpeedup(duration, { maxSeconds, targetSeconds });
    if (!plan.needsSpeedup) {
        await copyFileAsync(rawVideoPath, outputPath);
        return { duration, originalDuration: duration, speed: 1, warning: null };
    }

    if (!ffmpegBin) {
        await copyFileAsync(rawVideoPath, outputPath);
        return { duration, originalDuration: duration, speed: 1, warning: 'exceeded-30s-no-ffmpeg' };
    }

    const argsBase = (extraInputArgs = [], vfArgs = []) => [
        '-y',
        ...extraInputArgs,
        '-i', rawVideoPath,
        ...vfArgs,
        '-an',
        '-c:v', 'libvpx',
        '-deadline', 'realtime',
        '-cpu-used', '8',
        '-threads', '4',
        '-crf', '34',
        '-b:v', '0',
        outputPath,
    ];
    const ffmpegTimeout = 240_000;

    let res = spawnSync(
        ffmpegBin,
        argsBase([], ['-filter:v', `setpts=PTS/${plan.speed}`]),
        { encoding: 'utf8', timeout: ffmpegTimeout },
    );
    let appliedSpeed = plan.speed;
    if (res.status !== 0 || !existsSync(outputPath)) {
        // Playwright's minimal ffmpeg build omits setpts filter; scale input timestamps instead.
        const itsscale = computeItsscale(plan.speed);
        res = spawnSync(
            ffmpegBin,
            argsBase(['-itsscale', String(itsscale)]),
            { encoding: 'utf8', timeout: ffmpegTimeout },
        );
    }
    if (res.status !== 0 || !existsSync(outputPath)) {
        const trimSeconds = Math.max(0.5, Number((duration - Math.min(targetSeconds, maxSeconds - 2)).toFixed(2)));
        appliedSpeed = 1;
        res = spawnSync(
            ffmpegBin,
            ['-y', '-ss', String(trimSeconds), '-i', rawVideoPath, '-an', '-c:v', 'copy', outputPath],
            { encoding: 'utf8', timeout: 30_000 },
        );
        if (res.status !== 0 || !existsSync(outputPath)) {
            res = spawnSync(
                ffmpegBin,
                argsBase(['-ss', String(trimSeconds)]),
                { encoding: 'utf8', timeout: ffmpegTimeout },
            );
        }
    }
    if (res.status !== 0 || !existsSync(outputPath)) {
        await copyFileAsync(rawVideoPath, outputPath);
        return { duration, originalDuration: duration, speed: 1, warning: 'exceeded-30s-ffmpeg-failed' };
    }

    const finalDuration = getVideoDurationSeconds(outputPath, ffmpegBin);
    const warning = finalDuration !== null && finalDuration > maxSeconds ? 'exceeded-30s' : null;
    return {
        duration: finalDuration ?? plan.estimatedDuration,
        originalDuration: duration,
        speed: appliedSpeed,
        warning,
    };
}

/** Tốc độ phát của video có thương hiệu (chủ duyệt 20/12/2026: nhanh hơn 1,25 lần). */
export const BRANDED_SPEED = 1.25;

/**
 * Tìm ffmpeg bản đầy đủ (có libopus/libvpx-vp9) — bản đi kèm Playwright không có âm thanh.
 * Thứ tự: KH_FFMPEG, gói winget Gyan.FFmpeg, ffmpeg trên PATH.
 */
export function findFullFfmpeg() {
    const candidates = [];
    if (process.env.KH_FFMPEG) candidates.push(process.env.KH_FFMPEG);
    if (process.platform === 'win32') {
        const pkgRoot = join(homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages');
        if (existsSync(pkgRoot)) {
            for (const pkg of readdirSync(pkgRoot).filter(n => n.startsWith('Gyan.FFmpeg'))) {
                for (const build of readdirSync(join(pkgRoot, pkg)).filter(n => n.startsWith('ffmpeg-'))) {
                    candidates.push(join(pkgRoot, pkg, build, 'bin', 'ffmpeg.exe'));
                }
            }
        }
    }
    candidates.push('ffmpeg');
    for (const bin of candidates) {
        const res = spawnSync(bin, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 15_000 });
        if (res.status === 0 && /libopus/.test(res.stdout) && /libvpx-vp9/.test(res.stdout)) return bin;
    }
    return null;
}

/** Tham số ffmpeg: tăng tốc, trộn nhạc nền nhỏ có fade, VP9 + Opus. */
export function brandedFfmpegArgs({ rawPath, musicPath, outputPath, rawSeconds, speed = BRANDED_SPEED }) {
    const out = Number((rawSeconds / speed).toFixed(2));
    const fadeOutStart = Math.max(0, Number((out - 2.5).toFixed(2)));
    return [
        '-y', '-i', rawPath, '-i', musicPath,
        '-filter_complex',
        `[0:v]setpts=PTS/${speed},fps=25[v];` +
        `[1:a]atrim=0:${out},asetpts=PTS-STARTPTS,volume=0.45,afade=t=in:d=1.2,afade=t=out:st=${fadeOutStart}:d=2.5[a]`,
        '-map', '[v]', '-map', '[a]',
        '-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4',
        '-c:a', 'libopus', '-b:a', '96k',
        '-t', String(out),
        outputPath,
    ];
}

export async function finalizeBrandedVideo(rawPath, outputPath, { musicPath, ffmpegBin = findFullFfmpeg(), speed = BRANDED_SPEED } = {}) {
    await mkdir(dirname(outputPath), { recursive: true });
    const rawSeconds = getVideoDurationSeconds(rawPath, ffmpegBin ?? findFfmpegExecutable());
    if (!ffmpegBin || !rawSeconds || !musicPath) return null;
    const res = spawnSync(ffmpegBin, brandedFfmpegArgs({ rawPath, musicPath, outputPath, rawSeconds, speed }),
        { encoding: 'utf8', timeout: 600_000 });
    if (res.status !== 0 || !existsSync(outputPath)) return null;
    const duration = getVideoDurationSeconds(outputPath, ffmpegBin);
    return { duration, originalDuration: rawSeconds, speed, warning: null, audio: true };
}
