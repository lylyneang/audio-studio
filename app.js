// Sam Audio Studio — 100% client-side, Web Audio API. No server, audio never leaves the phone.
"use strict";
const $ = id => document.getElementById(id);
let actx = null;
function ac() {
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === "suspended") actx.resume();
  return actx;
}
function fmtTime(s) { s = Math.max(0, s || 0); const m = Math.floor(s / 60), ss = Math.floor(s % 60); return m + ":" + String(ss).padStart(2, "0"); }
function setStatus(el, msg) { if (el) el.textContent = msg; }
async function loadFile(file) {
  const buf = await file.arrayBuffer();
  return await ac().decodeAudioData(buf);
}
function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
// ---- WAV encoder (16-bit PCM) ----
function audioBufferToWav(buffer) {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const sr = buffer.sampleRate, len = buffer.length * numCh;
  const out = new DataView(new ArrayBuffer(44 + len * 2));
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, "RIFF"); out.setUint32(4, 36 + len * 2, true); ws(8, "WAVE"); ws(12, "fmt ");
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, numCh, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * numCh * 2, true);
  out.setUint16(32, numCh * 2, true); out.setUint16(34, 16, true); ws(36, "data");
  out.setUint32(40, len * 2, true);
  const chans = []; for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < buffer.length; i++) for (let c = 0; c < numCh; c++) {
    let v = Math.max(-1, Math.min(1, chans[c][i]));
    out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7FFF, true); o += 2;
  }
  return new Blob([out.buffer], { type: "audio/wav" });
}
// ---- Level meter ----
const meterRafs = {};
function startMeter(key, analyser, barEl) {
  stopMeter(key);
  const data = new Uint8Array(analyser.fftSize);
  const tick = () => {
    analyser.getByteTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i] - 128) / 128; if (v > peak) peak = v; }
    if (barEl) barEl.style.width = Math.min(100, peak * 100).toFixed(1) + "%";
    meterRafs[key] = requestAnimationFrame(tick);
  };
  tick();
}
function stopMeter(key) { if (meterRafs[key]) { cancelAnimationFrame(meterRafs[key]); delete meterRafs[key]; } }
// ---- Tabs ----
document.querySelectorAll(".tabs button").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    $(btn.dataset.tab).classList.add("active");
  });
});
function bindSlider(id, outId, fmt) {
  const s = $(id), o = $(outId);
  const upd = () => { if (o) o.textContent = fmt(parseFloat(s.value)); };
  s.addEventListener("input", upd); upd();
}

// ================= MASTERING =================
let mBuf = null, mSrc = null, mAnIn = null, mAnOut = null;
$("masterFile").addEventListener("change", async e => {
  const f = e.target.files[0]; if (!f) return;
  setStatus($("mStatus"), "កំពុងអានឯកសារ...");
  try {
    mBuf = await loadFile(f);
    $("mName").textContent = f.name + "  •  " + fmtTime(mBuf.duration);
    $("mPlay").disabled = false; $("mExport").disabled = false; $("mAuto").disabled = false;
    $("mAutoResult").style.display = "none"; $("mAutoResult").textContent = "";
    setStatus($("mStatus"), "រួចរាល់ — ចុច AI Auto Master ឬ លេង ដើម្បីស្តាប់");
  } catch (err) { setStatus($("mStatus"), "អានឯកសារមិនបាន — សាក MP3 ឬ WAV ផ្សេង"); }
});
function mParams() {
  return {
    bass: parseFloat($("mBass").value), mid: parseFloat($("mMid").value), tre: parseFloat($("mTre").value),
    thr: parseFloat($("mThr").value), ratio: parseFloat($("mRatio").value),
    lim: parseFloat($("mLim").value), gain: parseFloat($("mGain").value)
  };
}
// Build the mastering chain in any BaseAudioContext (live or offline). Returns {input, output, analyserIn, analyserOut}
function buildMasterChain(ctx, src, p) {
  const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 30; // always on: cut sub-rumble below 30 Hz
  const low = ctx.createBiquadFilter(); low.type = "lowshelf"; low.frequency.value = 200; low.gain.value = p.bass;
  const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.frequency.value = 1000; mid.Q.value = 0.8; mid.gain.value = p.mid;
  const hi = ctx.createBiquadFilter(); hi.type = "highshelf"; hi.frequency.value = 4000; hi.gain.value = p.tre;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = p.thr; comp.ratio.value = p.ratio;
  comp.attack.value = 0.003; comp.release.value = 0.25; comp.knee.value = 12;
  const makeup = ctx.createGain(); makeup.gain.value = Math.pow(10, p.gain / 20);
  const lim = ctx.createDynamicsCompressor(); // limiter LAST, so makeup gain can never clip
  lim.threshold.value = p.lim; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.1; lim.knee.value = 0;
  const anIn = ctx.createAnalyser(); anIn.fftSize = 2048;
  const anOut = ctx.createAnalyser(); anOut.fftSize = 2048;
  src.connect(anIn); anIn.connect(hp); hp.connect(low); low.connect(mid); mid.connect(hi); hi.connect(comp);
  comp.connect(makeup); makeup.connect(lim); lim.connect(anOut);
  return { anIn, anOut, end: anOut };
}
function stopMaster() {
  if (mSrc) { try { mSrc.stop(); } catch (e) {} mSrc.disconnect(); mSrc = null; }
  stopMeter("mIn"); stopMeter("mOut");
  $("mInBar").style.width = "0%"; $("mOutBar").style.width = "0%";
}
$("mPlay").addEventListener("click", () => {
  if (!mBuf) return;
  stopMaster();
  const ctx = ac(), p = mParams();
  mSrc = ctx.createBufferSource(); mSrc.buffer = mBuf;
  const chain = buildMasterChain(ctx, mSrc, p);
  chain.end.connect(ctx.destination);
  mAnIn = chain.anIn; mAnOut = chain.anOut;
  startMeter("mIn", mAnIn, $("mInBar")); startMeter("mOut", mAnOut, $("mOutBar"));
  mSrc.onended = () => { stopMaster(); setStatus($("mStatus"), "ចប់"); };
  mSrc.start();
  setStatus($("mStatus"), "កំពុងលេង...");
});
$("mStop").addEventListener("click", () => { stopMaster(); setStatus($("mStatus"), "ឈប់"); });
$("mExport").addEventListener("click", async () => {
  if (!mBuf) return;
  setStatus($("mStatus"), "កំពុង export...");
  try {
    const p = mParams();
    const off = new OfflineAudioContext(2, mBuf.length, mBuf.sampleRate);
    const src = off.createBufferSource(); src.buffer = mBuf;
    const chain = buildMasterChain(off, src, p);
    chain.end.connect(off.destination);
    src.start();
    const rendered = await off.startRendering();
    downloadBlob(audioBufferToWav(rendered), "sam-master.wav");
    setStatus($("mStatus"), "ទាញយករួចរាល់ — sam-master.wav");
  } catch (err) { setStatus($("mStatus"), "Export មិនបាន — សាកម្តងទៀត"); }
});

// ================= AI AUTO MASTER (on-device) =================
// Smart on-device analysis — a real FFT spectral estimate + loudness +
// dynamics. NOT a cloud AI like LANDR: no server, no upload, no cost.
// Every number comes from the decoded buffer.
// --- Iterative radix-2 FFT (in place, real + imaginary arrays) ---
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi; cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
}
function analyzeMasterBuffer(buf) {
  const sr = buf.sampleRate, nCh = buf.numberOfChannels, len = buf.length;
  const chans = [];
  for (let c = 0; c < nCh; c++) chans.push(buf.getChannelData(c));
  // Time domain: true peak, RMS, crest factor, approx loudness.
  let peak = 0, sumSq = 0;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < nCh; c++) {
      const v = chans[c][i];
      const a = Math.abs(v); if (a > peak) peak = a;
      sumSq += v * v;
    }
  }
  const total = len * nCh;
  const rms = Math.sqrt(sumSq / total);
  const peakDb = peak > 0 ? 20 * Math.log10(peak) : -96;
  const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -96;
  const crestDb = Math.max(0, peakDb - rmsDb);
  const lufsEst = rmsDb + 3; // ប៉ាន់ស្មាន៖ K-weighting បន្ថែមប្រហែល +3 dB
  // Frequency domain: real FFT on up to 40 windowed frames across the track.
  const N = 4096, frames = Math.min(40, Math.max(1, Math.floor(len / N)));
  const re = new Float32Array(N), im = new Float32Array(N);
  const bands = { sub: 0, low: 0, lowmid: 0, mid: 0, pres: 0, air: 0, tot: 0 };
  const binHz = sr / N, nyq = sr / 2;
  const bandOf = f => f < 80 ? "sub" : f < 250 ? "low" : f < 500 ? "lowmid" : f < 2000 ? "mid" : f < 6000 ? "pres" : "air";
  for (let fr = 0; fr < frames; fr++) {
    const start = Math.floor((fr + 0.5) * len / frames) - N / 2;
    for (let i = 0; i < N; i++) {
      const idx = Math.max(0, Math.min(len - 1, start + i));
      let x = 0;
      for (let c = 0; c < nCh; c++) x += chans[c][idx];
      const w = 0.5 * (1 - Math.cos(2 * Math.PI * i / (N - 1))); // Hann window
      re[i] = x / nCh * w; im[i] = 0;
    }
    fft(re, im);
    const top = Math.min(N / 2, Math.floor(16000 / binHz));
    for (let k = 1; k <= top; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const f = k * binHz;
      bands[bandOf(f)] += p; bands.tot += p;
    }
  }
  const share = b => bands.tot > 0 ? bands[b] / bands.tot : 0;
  const b = { sub: share("sub"), low: share("low"), lowmid: share("lowmid"), mid: share("mid"), pres: share("pres"), air: share("air") };
  // Findings in short Khmer, from the measured spectrum.
  const findings = [];
  const lowSum = b.sub + b.low, highSum = b.pres + b.air;
  if (lowSum > 0.38) findings.push("បាសខ្លាំងពេក");
  else if (lowSum < 0.15) findings.push("បាសតិច");
  if (b.lowmid > 0.22 && b.lowmid > b.mid * 0.9) findings.push("កណ្តាលក្រាស់ (ភក់)");
  if (highSum < 0.12) findings.push("សំឡេងខ្ពស់តិច (ស្រអាប់)");
  else if (b.pres > 0.28) findings.push("សំឡេងខ្ពស់ចាស់ពេក");
  if (lufsEst < -20) findings.push("បទស្ងាត់");
  else if (lufsEst > -10) findings.push("បទខ្លាំងហើយ");
  if (crestDb > 16) findings.push("ឌីណាមិកធំ");
  else if (crestDb < 8) findings.push("ឌីណាមិកតូច");
  if (findings.length === 0) findings.push("សមតុល្យសំឡេងល្អ");
  return { peakDb, rmsDb, crestDb, lufsEst, bands: b, findings };
}
function setMasterSlider(id, value) {
  const s = $(id);
  s.value = value;
  s.dispatchEvent(new Event("input")); // refreshes the value label via bindSlider
}
$("mAuto").addEventListener("click", async () => {
  if (!mBuf) { setStatus($("mStatus"), "ជ្រើសរើសបទសិន"); return; }
  setStatus($("mStatus"), "AI កំពុងស្តាប់ និងវិភាគបទ...");
  await new Promise(r => setTimeout(r, 40));
  const a = analyzeMasterBuffer(mBuf);
  const b = a.bands;
  // Per-band EQ from the measured FFT spectrum (gentle, max ±2 dB).
  const bass = (b.sub + b.low) > 0.38 ? -1.5 : ((b.sub + b.low) < 0.15 ? 1 : 0);
  const mid = (b.lowmid > 0.22 && b.lowmid > b.mid * 0.9) ? -1.5 : 0;
  const tre = (b.pres + b.air) < 0.12 ? 2 : ((b.pres + b.air) < 0.18 ? 1 : (b.pres > 0.28 ? -1 : 0));
  // Compressor: threshold follows the track level, ratio follows dynamics
  const thr = Math.round(Math.max(-28, Math.min(-10, a.rmsDb + 8)));
  const ratio = a.crestDb > 16 ? 3 : (a.crestDb > 12 ? 2.5 : (a.crestDb > 8 ? 2 : 1.5));
  const lim = -1; // limiter ceiling -1.0 dB, always
  const gain = Math.max(0, Math.min(12, Math.round(-14 - a.lufsEst)));
  setMasterSlider("mBass", bass);
  setMasterSlider("mMid", mid);
  setMasterSlider("mTre", tre);
  setMasterSlider("mThr", thr);
  setMasterSlider("mRatio", ratio);
  setMasterSlider("mLim", lim);
  setMasterSlider("mGain", gain);
  const fmt = v => (v > 0 ? "+" : "") + v + " dB";
  const res = $("mAutoResult");
  res.style.display = "block";
  res.innerHTML =
    "🔍 AI ឃើញថា៖ " + a.findings.join(" • ") + "<br>" +
    "📊 ខ្ពស់បំផុត " + a.peakDb.toFixed(1) + " dB • មធ្យម " + a.rmsDb.toFixed(1) + " dB" +
    " • ខ្លាំងប្រហែល " + a.lufsEst.toFixed(1) + " LUFS (ប៉ាន់ស្មាន) • ឌីណាមិក " + a.crestDb.toFixed(1) + " dB<br>" +
    "⚙️ កំណត់រួច៖ បាស " + fmt(bass) + " • កណ្តាល " + fmt(mid) + " • ខ្ពស់ " + fmt(tre) +
    " • បង្ហាប់ " + thr + " dB / " + ratio + ":1 • Limiter −1 dB • បង្កើន +" + gain + " dB" +
    "<br>កាត់សំឡេងក្រោម 30 Hz ហើយ។ ចុច លេង ដើម្បីស្តាប់ — កែដោយដៃបាន។";
  setStatus($("mStatus"), "AI Auto Master រួចរាល់ — ចុច លេង ដើម្បីស្តាប់");
});

bindSlider("mBass", "mBassV", v => (v > 0 ? "+" : "") + v + " dB");
bindSlider("mMid", "mMidV", v => (v > 0 ? "+" : "") + v + " dB");
bindSlider("mTre", "mTreV", v => (v > 0 ? "+" : "") + v + " dB");
bindSlider("mThr", "mThrV", v => v + " dB");
bindSlider("mRatio", "mRatioV", v => v + ":1");
bindSlider("mLim", "mLimV", v => v + " dB");
bindSlider("mGain", "mGainV", v => "+" + v + " dB");

// ================= CLEAN VOICE =================
let vBufRaw = null, vBuf = null, vSrc = null;
$("voiceFile").addEventListener("change", async e => {
  const f = e.target.files[0]; if (!f) return;
  setStatus($("vStatus"), "កំពុងអានឯកសារ...");
  try {
    vBufRaw = await loadFile(f);
    $("vName").textContent = f.name + "  •  " + fmtTime(vBufRaw.duration);
    applyVoiceGate();
    $("vPlay").disabled = false; $("vExport").disabled = false;
    setStatus($("vStatus"), "រួចរាល់ — ចុច លេង ដើម្បីស្តាប់");
  } catch (err) { setStatus($("vStatus"), "អានឯកសារមិនបាន — សាក MP3 ឬ WAV ផ្សេង"); }
});
// Real noise gate in JS: envelope follower, quiet parts fade to silence.
function applyVoiceGate() {
  if (!vBufRaw) return;
  const thrDb = parseFloat($("vGate").value);
  const thr = Math.pow(10, thrDb / 20);
  const sr = vBufRaw.sampleRate;
  const aAtk = 1 - Math.exp(-1 / (0.005 * sr));   // 5 ms attack
  const aRel = 1 - Math.exp(-1 / (0.12 * sr));    // 120 ms release
  vBuf = ac().createBuffer(vBufRaw.numberOfChannels, vBufRaw.length, sr);
  for (let c = 0; c < vBufRaw.numberOfChannels; c++) {
    const inp = vBufRaw.getChannelData(c), out = vBuf.getChannelData(c);
    let env = 0, gain = 0;
    for (let i = 0; i < inp.length; i++) {
      const a = Math.abs(inp[i]);
      env = a > env ? env + aAtk * (a - env) : env + aRel * (a - env);
      const target = env > thr ? 1 : 0;
      gain += (target > gain ? aAtk : aRel) * (target - gain);
      out[i] = inp[i] * gain;
    }
  }
}
$("vGate").addEventListener("input", () => { if (vBufRaw) applyVoiceGate(); });
function vParams() {
  return { hp: parseFloat($("vHp").value), pres: parseFloat($("vPres").value) };
}
function buildVoiceChain(ctx, src, p) {
  const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = p.hp;
  const pres = ctx.createBiquadFilter(); pres.type = "peaking"; pres.frequency.value = 3000; pres.Q.value = 1; pres.gain.value = p.pres;
  const an = ctx.createAnalyser(); an.fftSize = 2048;
  src.connect(hp); hp.connect(pres); pres.connect(an);
  return { an, end: an };
}
function stopVoice() {
  if (vSrc) { try { vSrc.stop(); } catch (e) {} vSrc.disconnect(); vSrc = null; }
  stopMeter("v"); $("vBar").style.width = "0%";
}
$("vPlay").addEventListener("click", () => {
  if (!vBuf) return;
  stopVoice();
  const ctx = ac(), p = vParams();
  vSrc = ctx.createBufferSource(); vSrc.buffer = vBuf;
  const chain = buildVoiceChain(ctx, vSrc, p);
  chain.end.connect(ctx.destination);
  startMeter("v", chain.an, $("vBar"));
  vSrc.onended = () => { stopVoice(); setStatus($("vStatus"), "ចប់"); };
  vSrc.start();
  setStatus($("vStatus"), "កំពុងលេង...");
});
$("vStop").addEventListener("click", () => { stopVoice(); setStatus($("vStatus"), "ឈប់"); });
$("vExport").addEventListener("click", async () => {
  if (!vBuf) return;
  setStatus($("vStatus"), "កំពុង export...");
  try {
    const p = vParams();
    const off = new OfflineAudioContext(2, vBuf.length, vBuf.sampleRate);
    const src = off.createBufferSource(); src.buffer = vBuf;
    const chain = buildVoiceChain(off, src, p);
    chain.end.connect(off.destination);
    src.start();
    const rendered = await off.startRendering();
    downloadBlob(audioBufferToWav(rendered), "sam-voice-clean.wav");
    setStatus($("vStatus"), "ទាញយករួចរាល់ — sam-voice-clean.wav");
  } catch (err) { setStatus($("vStatus"), "Export មិនបាន — សាកម្តងទៀត"); }
});
bindSlider("vHp", "vHpV", v => v + " Hz");
bindSlider("vGate", "vGateV", v => v + " dB");
bindSlider("vPres", "vPresV", v => (v > 0 ? "+" : "") + v + " dB");

// ================= MIX (ADD / REMOVE SOUND) =================
const tracks = {
  A: { buf: null, vol: 0.8, muted: false, start: 0, end: 0, src: null },
  B: { buf: null, vol: 0.8, muted: false, start: 0, end: 0, src: null }
};
function trackEls(k) { return { file: $("mixFile" + k), name: $("mixName" + k), vol: $("mixVol" + k), volV: $("mixVolV" + k), mute: $("mixMute" + k), rem: $("mixRem" + k), ts: $("mixTs" + k), tsV: $("mixTsV" + k), te: $("mixTe" + k), teV: $("mixTeV" + k) }; }
function setupTrack(k) {
  const el = trackEls(k), t = tracks[k];
  el.file.addEventListener("change", async e => {
    const f = e.target.files[0]; if (!f) return;
    setStatus($("xStatus"), "កំពុងអាន " + (k === "A" ? "បទទី 1" : "បទទី 2") + "...");
    try {
      t.buf = await loadFile(f);
      t.start = 0; t.end = t.buf.duration;
      el.name.textContent = f.name + "  •  " + fmtTime(t.buf.duration);
      el.ts.max = t.buf.duration; el.ts.value = 0;
      el.te.max = t.buf.duration; el.te.value = t.buf.duration; el.te.step = 0.1; el.ts.step = 0.1;
      el.tsV.textContent = "0:00"; el.teV.textContent = fmtTime(t.buf.duration);
      $("xPlay").disabled = !(tracks.A.buf || tracks.B.buf);
      $("xExport").disabled = !(tracks.A.buf || tracks.B.buf);
      setStatus($("xStatus"), "រួចរាល់");
    } catch (err) { setStatus($("xStatus"), "អានឯកសារមិនបាន"); }
  });
  el.vol.addEventListener("input", () => { t.vol = parseFloat(el.vol.value) / 100; el.volV.textContent = el.vol.value + "%"; });
  el.mute.addEventListener("click", () => {
    t.muted = !t.muted;
    el.mute.textContent = t.muted ? "បើកសំឡេងវិញ" : "បិទសំឡេង";
    el.mute.classList.toggle("on", t.muted);
  });
  el.rem.addEventListener("click", () => {
    t.buf = null; t.muted = false; t.start = 0; t.end = 0;
    el.file.value = ""; el.name.textContent = "";
    el.mute.textContent = "បិទសំឡេង"; el.mute.classList.remove("on");
    $("xPlay").disabled = !(tracks.A.buf || tracks.B.buf);
    $("xExport").disabled = !(tracks.A.buf || tracks.B.buf);
    setStatus($("xStatus"), "ដកបទចេញរួច");
  });
  el.ts.addEventListener("input", () => {
    t.start = parseFloat(el.ts.value);
    if (t.start > t.end) { t.end = t.start; el.te.value = t.start; el.teV.textContent = fmtTime(t.end); }
    el.tsV.textContent = fmtTime(t.start);
  });
  el.te.addEventListener("input", () => {
    t.end = parseFloat(el.te.value);
    if (t.end < t.start) { t.start = t.end; el.ts.value = t.end; el.tsV.textContent = fmtTime(t.start); }
    el.teV.textContent = fmtTime(t.end);
  });
}
setupTrack("A"); setupTrack("B");
let mixSrcs = [];
function stopMix() {
  mixSrcs.forEach(s => { try { s.stop(); } catch (e) {} try { s.disconnect(); } catch (e) {} });
  mixSrcs = [];
  stopMeter("x"); $("xBar").style.width = "0%";
}
function mixDuration() {
  let d = 0;
  for (const k of ["A", "B"]) { const t = tracks[k]; if (t.buf) d = Math.max(d, Math.max(0, t.end - t.start)); }
  return d;
}
$("xPlay").addEventListener("click", () => {
  if (!(tracks.A.buf || tracks.B.buf)) { setStatus($("xStatus"), "ជ្រើសរើសបទសិន"); return; }
  stopMix();
  const ctx = ac();
  const an = ctx.createAnalyser(); an.fftSize = 2048;
  an.connect(ctx.destination);
  startMeter("x", an, $("xBar"));
  for (const k of ["A", "B"]) {
    const t = tracks[k]; if (!t.buf) continue;
    const src = ctx.createBufferSource(); src.buffer = t.buf;
    const g = ctx.createGain(); g.gain.value = t.muted ? 0 : t.vol;
    src.connect(g); g.connect(an);
    src.start(0, t.start, Math.max(0.05, t.end - t.start));
    mixSrcs.push(src);
  }
  setStatus($("xStatus"), "កំពុងលេងលាយ...");
  const dur = mixDuration();
  setTimeout(() => { stopMix(); setStatus($("xStatus"), "ចប់"); }, dur * 1000 + 300);
});
$("xStop").addEventListener("click", () => { stopMix(); setStatus($("xStatus"), "ឈប់"); });
$("xExport").addEventListener("click", async () => {
  const dur = mixDuration();
  if (dur <= 0) { setStatus($("xStatus"), "ជ្រើសរើសបទសិន"); return; }
  setStatus($("xStatus"), "កំពុង export...");
  try {
    const off = new OfflineAudioContext(2, Math.ceil(dur * 44100), 44100);
    for (const k of ["A", "B"]) {
      const t = tracks[k]; if (!t.buf) continue;
      const src = off.createBufferSource(); src.buffer = t.buf;
      const g = off.createGain(); g.gain.value = t.muted ? 0 : t.vol;
      src.connect(g); g.connect(off.destination);
      src.start(0, t.start, Math.max(0.05, t.end - t.start));
    }
    const rendered = await off.startRendering();
    downloadBlob(audioBufferToWav(rendered), "sam-mix.wav");
    setStatus($("xStatus"), "ទាញយករួចរាល់ — sam-mix.wav");
  } catch (err) { setStatus($("xStatus"), "Export មិនបាន — សាកម្តងទៀត"); }
});
