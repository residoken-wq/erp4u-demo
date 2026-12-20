/**
 * Nhạc nền tự tổng hợp cho video Knowledge Hub (không dùng nhạc bên thứ ba).
 * Phong cách upbeat corporate-pop 124 BPM, vòng hợp âm C – G – Am – F (mỗi hợp âm 1 ô nhịp):
 * kick 4/4, clap phách 2-4, hi-hat móc 1/8 + 1/16, bass nảy móc, hợp âm pluck nhịp đảo phách
 * và arpeggio 1/16. 2 ô nhịp đầu là phần dạo (không kick) để mở video nhẹ nhàng.
 * Xuất WAV PCM 16-bit stereo 44.1 kHz.
 */
import { writeFile } from 'node:fs/promises';

export const SAMPLE_RATE = 44_100;
export const BPM = 124;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const INTRO_BARS = 2;

const hz = midi => 440 * 2 ** ((midi - 69) / 12);

// root (bass), triad (pluck), arp (16th)
const CHORDS = [
    { root: 36, triad: [60, 64, 67], arp: [72, 76, 79, 84] }, // C
    { root: 43, triad: [59, 62, 67], arp: [71, 74, 79, 83] }, // G
    { root: 45, triad: [60, 64, 69], arp: [72, 76, 81, 84] }, // Am
    { root: 41, triad: [60, 65, 69], arp: [72, 77, 81, 84] }, // F
];

function rng(seed) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Cộng một âm vào 2 kênh. gen(t) trả biên độ tại t (giây tính từ lúc bắt đầu nốt). */
function addVoice(left, right, startSec, durSec, pan, gen) {
    const start = Math.round(startSec * SAMPLE_RATE);
    const len = Math.min(left.length - start, Math.round(durSec * SAMPLE_RATE));
    for (let i = 0; i < len; i++) {
        const v = gen(i / SAMPLE_RATE);
        left[start + i] += v * (1 - pan);
        right[start + i] += v * pan;
    }
}

// Sóng răng cưa giới hạn băng (vài hoạ âm) để tiếng sáng nhưng không gắt.
const saw = (f, t, harmonics = 6) => {
    let v = 0;
    for (let h = 1; h <= harmonics; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
    return v * 0.55;
};

export function synthesize(seconds) {
    const total = Math.ceil(seconds * SAMPLE_RATE);
    const left = new Float32Array(total);
    const right = new Float32Array(total);
    const rand = rng(20261220);
    const bars = Math.ceil(seconds / BAR);

    for (let bar = 0; bar < bars; bar++) {
        const chord = CHORDS[bar % CHORDS.length];
        const t0 = bar * BAR;
        const full = bar >= INTRO_BARS;

        // Kick: sine quét tần số 150→48 Hz, mỗi phách.
        if (full) for (let b = 0; b < 4; b++) {
            addVoice(left, right, t0 + b * BEAT, 0.32, 0.5, t => {
                const f = 48 + 102 * Math.exp(-t * 28);
                const phase = 2 * Math.PI * (48 * t + (102 / 28) * (1 - Math.exp(-t * 28)));
                return Math.sin(phase) * Math.exp(-t * 9) * 0.5 * (f > 0 ? 1 : 0);
            });
        }
        // Clap phách 2 và 4: nhiễu với 3 xung ngắn.
        if (full) for (const b of [1, 3]) {
            addVoice(left, right, t0 + b * BEAT, 0.22, 0.5, t => {
                const burst = t < 0.03 ? (Math.floor(t / 0.01) % 2 ? 0.6 : 1) : 1;
                return (rand() * 2 - 1) * Math.exp(-t * 22) * 0.2 * burst;
            });
        }
        // Hi-hat: 1/16, nhấn ở móc 1/8 (offbeat), chéo trái phải.
        for (let s = 0; s < 16; s++) {
            const offbeat = s % 4 === 2;
            const gain = offbeat ? 0.075 : s % 2 ? 0.03 : 0.022;
            if (!full && !offbeat) continue;
            let prev = 0;
            addVoice(left, right, t0 + s * BEAT / 4, offbeat ? 0.09 : 0.04, s % 2 ? 0.62 : 0.4, t => {
                const n = rand() * 2 - 1;
                const hp = n - prev; prev = n; // lọc thông cao thô
                return hp * Math.exp(-t * (offbeat ? 45 : 90)) * gain;
            });
        }
        // Bass: nốt gốc nảy theo móc 1/8 (bỏ phách đầu để nhường kick), quãng 8 ở cuối ô nhịp.
        if (full) for (let e = 0; e < 8; e++) {
            if (e === 0) continue;
            const note = e === 7 ? chord.root + 12 : chord.root;
            const f = hz(note);
            addVoice(left, right, t0 + e * BEAT / 2, BEAT / 2 * 0.9, 0.5, t =>
                (Math.sin(2 * Math.PI * f * t) + 0.35 * saw(f, t, 4)) * Math.min(1, t / 0.004) * Math.exp(-t * 5) * 0.2);
        }
        // Pluck hợp âm: đảo phách (móc phách 1, 2, 3, 4 lệch 1/8), tắt nhanh.
        for (const at of [0.5, 1.5, 2.5, 3.25, 3.5]) {
            chord.triad.forEach((note, k) => {
                const f = hz(note) * (1 + (k - 1) * 0.0015);
                addVoice(left, right, t0 + at * BEAT, 0.3, 0.3 + k * 0.2, t =>
                    saw(f, t, 5) * Math.min(1, t / 0.003) * Math.exp(-t * 11) * 0.06);
            });
        }
        // Arpeggio 1/16 lên–xuống, tiếng chuông sáng.
        const pattern = [0, 1, 2, 3, 2, 1, 2, 3];
        for (let s = 0; s < 16; s++) {
            const f = hz(chord.arp[pattern[s % pattern.length]]);
            addVoice(left, right, t0 + s * BEAT / 4, 0.2, s % 2 ? 0.7 : 0.3, t =>
                (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(2 * Math.PI * f * 3 * t)) *
                Math.min(1, t / 0.002) * Math.exp(-t * 16) * (full ? 0.05 : 0.065));
        }
        // Pad nền mỏng giữ độ đầy.
        chord.triad.forEach(note => {
            const f = hz(note - 12);
            addVoice(left, right, t0, BAR + 0.2, 0.5, t => {
                const env = Math.min(1, t / 0.3) * Math.min(1, Math.max(0, (BAR + 0.2 - t) / 0.3));
                return env * (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 1.004 * t)) * 0.022;
            });
        });
    }

    // Vang ngắn, chéo kênh (delay 3/16 nhịp) cho cảm giác rộng.
    const d = Math.round(BEAT * 0.75 * SAMPLE_RATE);
    for (let i = d; i < total; i++) {
        left[i] += right[i - d] * 0.18;
        right[i] += left[i - d] * 0.18;
    }
    // Nén mềm để âm lượng đều, nghe "dày" hơn.
    for (let i = 0; i < total; i++) {
        left[i] = Math.tanh(left[i] * 1.6);
        right[i] = Math.tanh(right[i] * 1.6);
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
