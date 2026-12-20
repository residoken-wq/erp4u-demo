/**
 * Nhạc nền tự tổng hợp cho video Knowledge Hub (không dùng nhạc bên thứ ba).
 * Ambient nhẹ: pad hợp âm Cmaj9 – Am9 – Fmaj7#11 – G6/9, mỗi hợp âm 4s, kèm nốt chuông
 * (sine tắt dần) rải chậm. Xuất WAV PCM 16-bit stereo 44.1 kHz.
 */
import { writeFile } from 'node:fs/promises';

export const SAMPLE_RATE = 44_100;
const CHORD_SECONDS = 4;

// Tần số MIDI → Hz
const hz = midi => 440 * 2 ** ((midi - 69) / 12);

const CHORDS = [
    { pad: [48, 55, 59, 62, 64], bells: [76, 79, 74, 72] }, // Cmaj9
    { pad: [45, 52, 55, 59, 60], bells: [72, 76, 71, 69] }, // Am9
    { pad: [41, 48, 52, 57, 59], bells: [69, 72, 71, 76] }, // Fmaj7#11
    { pad: [43, 50, 55, 57, 59], bells: [74, 71, 69, 67] }, // G6/9
];

/** Pseudo-random có seed để kết quả lặp lại được. */
function rng(seed) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function synthesize(seconds) {
    const total = Math.ceil(seconds * SAMPLE_RATE);
    const left = new Float32Array(total);
    const right = new Float32Array(total);
    const rand = rng(20261220);
    const chordLen = CHORD_SECONDS * SAMPLE_RATE;

    for (let start = 0, index = 0; start < total; start += chordLen, index++) {
        const chord = CHORDS[index % CHORDS.length];
        // Pad: sine + sine lệch nhẹ (chorus), attack/release mềm chồng lên hợp âm kế.
        const padLen = Math.min(total - start, chordLen + SAMPLE_RATE * 1.5);
        for (const note of chord.pad) {
            const f = hz(note);
            const detune = 1.003;
            const pan = 0.5 + (rand() - 0.5) * 0.6;
            for (let i = 0; i < padLen; i++) {
                const t = i / SAMPLE_RATE;
                const attack = Math.min(1, t / 1.2);
                const release = Math.min(1, Math.max(0, (padLen / SAMPLE_RATE - t) / 1.5));
                const env = attack * release * 0.045;
                const v = env * (Math.sin(2 * Math.PI * f * t) + 0.6 * Math.sin(2 * Math.PI * f * detune * t + 1.3)
                    + 0.18 * Math.sin(4 * Math.PI * f * t));
                left[start + i] += v * (1 - pan);
                right[start + i] += v * pan;
            }
        }
        // Chuông: 4 nốt rải mỗi nhịp 1s, tắt dần.
        chord.bells.forEach((note, k) => {
            const at = start + Math.round((k + 0.25) * SAMPLE_RATE);
            const f = hz(note);
            const len = Math.min(total - at, SAMPLE_RATE * 2.5);
            const pan = k % 2 ? 0.65 : 0.35;
            for (let i = 0; i < len; i++) {
                const t = i / SAMPLE_RATE;
                const env = Math.exp(-t * 2.2) * Math.min(1, t / 0.008) * 0.05;
                const v = env * (Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(2 * Math.PI * f * 2.01 * t));
                left[at + i] += v * (1 - pan);
                right[at + i] += v * pan;
            }
        });
    }

    // Vang đơn giản: 2 đường trễ hồi tiếp, chéo kênh.
    for (const [delay, gain] of [[0.137, 0.32], [0.211, 0.26]]) {
        const d = Math.round(delay * SAMPLE_RATE);
        for (let i = d; i < total; i++) {
            left[i] += right[i - d] * gain;
            right[i] += left[i - d] * gain;
        }
    }
    return { left, right };
}

export function toWav({ left, right }) {
    const frames = left.length;
    let peak = 1e-9;
    for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    const scale = 0.85 / peak;
    const buffer = Buffer.alloc(44 + frames * 4);
    buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + frames * 4, 4); buffer.write('WAVE', 8);
    buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(2, 22);
    buffer.writeUInt32LE(SAMPLE_RATE, 24); buffer.writeUInt32LE(SAMPLE_RATE * 4, 28); buffer.writeUInt16LE(4, 32);
    buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(frames * 4, 40);
    for (let i = 0; i < frames; i++) {
        buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i] * scale)) * 32767), 44 + i * 4);
        buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i] * scale)) * 32767), 46 + i * 4);
    }
    return buffer;
}

export async function writeBackgroundMusic(path, seconds) {
    await writeFile(path, toWav(synthesize(seconds)));
    return path;
}
