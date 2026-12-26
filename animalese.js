// @description Animal Crossing animalese for messages in the open channel
// @version 1.0.0
// @author ryanamay, Mocha (Sunbird port)
// @platform windows-x86_64
// @permissions gateway http native

const DLL_URL = "https://raw.githubusercontent.com/srbau/tmp/main/animalese.dll";
const DLL_SHA256 = "fe30d2c21361267da773596034f449759bd6fc868de4b337d2f13061243d3089";
const SOUNDS = "https://raw.githubusercontent.com/Equicord/Equibored/main/sounds/animalese";

const slider = (title, min, max, def) => ({ type: "slider", title, min, max, step: 0.05, default: def });
const settings = phoenix.settings.define({
  volume: slider("Volume", 0, 1, 0.5),
  speed: slider("Speed", 0.5, 1.5, 1),
  pitch: slider("Pitch", 0.75, 1.5, 1),
  maxLength: { type: "number", title: "Max message length", min: 1, max: 4000, default: 50 },
  own: { type: "switch", title: "Yap your own messages", default: true },
  quality: { type: "select", title: "Quality", default: "high",
    options: ["high", "med", "low"].map((value) => ({ value })) },
});

const cache = new Map();
let library;

function parseWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let format, channels, rate, bits;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = String.fromCharCode(...bytes.subarray(at, at + 4));
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") {
      format = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      rate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
    } else if (id === "data") {
      const width = bits / 8, step = width * channels;
      const data = new Int16Array(Math.floor(Math.min(size, bytes.length - body) / step));
      for (let i = 0; i < data.length; i++) {
        const p = body + i * step;
        data[i] = format === 3 ? Math.max(-1, Math.min(1, v.getFloat32(p, true))) * 32767
          : bits === 8 ? (v.getUint8(p) - 128) << 8
          : v.getInt16(p + width - 2, true);
      }
      return { rate, data };
    }
    at = body + size + (size & 1);
  }
  throw new Error("bad wav");
}

function load(n) {
  const url = `${SOUNDS}/${settings.quality}/sound${String(n).padStart(2, "0")}.wav`;
  if (!cache.has(url)) {
    cache.set(url, phoenix.fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return parseWav(r.bytes());
    }).catch((e) => { cache.delete(url); throw e; }));
  }
  return cache.get(url);
}

function indices(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i], pair = c + text[i + 1];
    if (pair === "sh" || pair === "th") { out.push(pair === "sh" ? 27 : 28); i++; }
    else if (c === "," || c === "?") out.push(30);
    else if (c !== text[i - 1] && c >= "a" && c <= "z") out.push(c.charCodeAt(0) - 96);
  }
  return out;
}

async function yap(text) {
  const list = indices(text);
  if (!list.length) return;
  const sounds = await Promise.all(list.map(load));
  const { rate } = sounds[0];
  const slot = Math.floor(rate * 0.09 / settings.speed);
  const pcm = new Int16Array(Math.floor(rate * 0.1 * list.length));
  const question = text.endsWith("?"), tail = list.length * 0.8;

  sounds.forEach(({ data }, i) => {
    let shift = 2.8 * settings.pitch + Math.random() * 0.15;
    if (question && i >= tail) shift += ((i - tail) / (list.length * 0.2)) * 0.1 + 0.1;
    const offset = i * slot;
    const n = Math.min(Math.floor(data.length / shift), pcm.length - offset);
    for (let j = 0; j < n; j++) pcm[offset + j] = data[Math.floor(j * shift)] * settings.volume;
  });

  const wav = new Uint8Array(44 + pcm.length * 2);
  const v = new DataView(wav.buffer);
  const tag = (at, s) => [...s].forEach((c, i) => (wav[at + i] = c.charCodeAt(0)));
  const playRate = Math.round(rate * settings.pitch);
  tag(0, "RIFF"); v.setUint32(4, wav.length - 8, true); tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, playRate, true); v.setUint32(28, playRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, "data"); v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((s, i) => v.setInt16(44 + i * 2, s, true));

  const hex = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, "0"));
  library ??= phoenix.native.load(DLL_URL, DLL_SHA256).catch((e) => { library = undefined; throw e; });
  phoenix.native.call(await library, "play", Array.from(wav, (b) => hex[b]).join(""));
}

phoenix.on(phoenix.gateway.messageCreate, (m) => {
  const here = phoenix.here?.();
  if (!phoenix.native || !m.content || m.author.bot || m.channel_id !== here?.channelId) return;
  if (/https?:\/\/\S+/.test(m.content) || m.content.length > settings.maxLength) return;
  if (!settings.own && m.author.id === here.userId) return;
  yap(m.content.toLowerCase()).catch((e) => phoenix.log.error(`[Animalese] ${e}`));
});
