#!/usr/bin/env python3
"""Render the Hopla demo video (no voice): scenes from docs/gallery + cards, burned-in subtitles, synthesized music."""
import subprocess, wave, re, sys, os, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'build', 'hopla-demo.mp4')
W, H, FPS = 1920, 1080, 30
G = lambda n: os.path.join(ROOT, 'docs', 'gallery', n)
SF = '/System/Library/Fonts/SFNS.ttf'
MONO = '/System/Library/Fonts/SFNSMono.ttf'
def font(sz, path=SF): return ImageFont.truetype(path, sz)
BG1, BG2 = (14, 11, 20), (44, 22, 66)
ACC = (255, 120, 90)

def bg():
    y = np.linspace(0, 1, H)[:, None]; x = np.linspace(0, 1, W)[None, :]
    t = np.clip(0.6 * (1 - y) * x + 0.4 * np.exp(-((x - .75) ** 2 + (y - .35) ** 2) * 6), 0, 1)
    a = np.array(BG1)[None, None] * (1 - t[..., None]) + np.array(BG2)[None, None] * t[..., None]
    return Image.fromarray(a.astype('uint8'))

def card(title, lines=(), kicker=None, mono=None, chips=()):
    im = bg(); d = ImageDraw.Draw(im); x, y = 160, 250
    if kicker: d.text((x, y - 70), kicker.upper(), font=font(30), fill=ACC); 
    d.text((x, y), title, font=font(84), fill='white'); y += 140
    for l in lines: d.text((x, y), l, font=font(44), fill=(200, 195, 215)); y += 66
    if chips:
        y += 30; cx = x
        for txt, col in chips:
            w = d.textlength(txt, font=font(36)) + 60
            d.rounded_rectangle((cx, y, cx + w, y + 64), 32, fill=col); d.text((cx + 30, y + 12), txt, font=font(36), fill='white'); cx += w + 24
    if mono:
        y += 20; d.rounded_rectangle((x - 30, y, W - 160, y + 70 + 46 * len(mono)), 24, fill=(24, 20, 34))
        for i, l in enumerate(mono): d.text((x, y + 35 + 46 * i), l, font=font(32, MONO), fill=(190, 230, 200) if l.strip().startswith('//') else (235, 230, 245))
    return im

def gallery(name):
    im = Image.open(G(name)).convert('RGB'); im = im.resize((int(im.width * H / im.height), H), Image.LANCZOS)
    b = bg(); b.paste(im, ((W - im.width) // 2, 0)); return b

def phone(path, crop=None, title=None, lines=()):
    sc = Image.open(path).convert('RGB')
    if crop: sc = sc.crop(crop)
    h = 720; sc = sc.resize((int(sc.width * h / sc.height), h), Image.LANCZOS)
    m = Image.new('L', sc.size, 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, *sc.size), 48, fill=255)
    b = card(title or '', lines) if title else bg(); px = W - sc.width - 200 if title else (W - sc.width) // 2
    b.paste(sc, (px, 110), m); return b

def shot(name, title, sub):
    """Real screen capture (docs/video/) under a short caption."""
    b = bg(); d = ImageDraw.Draw(b)
    d.text((80, 40), title, font=font(52), fill='white'); d.text((80, 108), sub, font=font(32), fill=(200, 195, 215))
    im = Image.open(os.path.join(ROOT, 'docs', 'video', name)).convert('RGB')
    h = 1080 - 180 - 150; im = im.resize((int(im.width * h / im.height), h), Image.LANCZOS)
    m = Image.new('L', im.size, 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, *im.size), 28, fill=255)
    b.paste(im, ((W - im.width) // 2, 180), m); return b

iph = lambda n: os.path.join(ROOT, 'docs', 'real-runs', 'iphone', n)
scenes = [  # (start, end, image)
    (0, 10, card('Small web chores, every day', ['Sign up. Book. Write to support.', 'Tiny fields, cookie walls,', 'often a language you don\'t speak.'], kicker='The problem')),
    (10, 20, gallery('g0.jpg')),
    (20, 30, gallery('g1.jpg')),
    (30, 55, gallery('g2.jpg')),
    (55, 70, phone(iph('httpbin.png'), crop=(0, 1500, 1320, 2868), title='Review before sending', lines=['Every value on one card.', 'Nothing is sent yet.', 'Only a long press submits.'])),
    (70, 80, gallery('g6.jpg')),
    (80, 105, card('Hybrid by design', ['Apple Intelligence on the phone when it can.', 'Gemini via Firebase AI Logic when it can\'t:', 'no Apple Intelligence, a failed step, a new language.'], kicker='Firebase AI Logic', chips=[('On device', (40, 150, 90)), ('Gemini', (50, 110, 230)), ('App Check', (90, 80, 120))])),
    (105, 120, card('One switch in code', [], kicker='Extension/Hybrid.swift', mono=[
        'static func session(_ engine: Engine, instructions: String)',
        '    -> LanguageModelSession {',
        '  if engine == .cloud {',
        '    let model = FirebaseAI.firebaseAI(backend: .vertexAI(location: "global"))',
        '      .geminiLanguageModel(name: "gemini-3.5-flash-lite")',
        '    return LanguageModelSession(model: model, instructions: instructions)',
        '  }',
        '  return LanguageModelSession(instructions: instructions)  // on device',
        '}'])),
    (120, 135, card('Shared recipes, no personal data', ['Solved forms become field roles, never values.', 'A Cloud Function checks for PII, Firestore stores them.'], kicker='Cloud Functions + Firestore', mono=[
        '// recipes/httpbin.org/forms/post',
        '{ "custname": "fullName", "custtel": "phone",',
        '  "custemail": "email", "uid": "<firebase-auth uid>" }'])),
    (135, 150, gallery('g4.jpg')),
    (150, 160, shot('aviasales-mac.jpg', 'Live: aviasales.com in Safari on the Mac', 'Route and date from the goal: Madrid to Barcelona, Tue Dec 15. It never buys.')),
    (160, 172, card('Hopla', ['Private first. Cloud when needed.', 'You always press Submit.', '', 'github.com/elcodabra/safari-agent'], kicker='#BuildHybridAI 2026')),
]
DUR = scenes[-1][1]

def srt(path):
    out = []
    for blk in open(path, encoding='utf-8').read().strip().split('\n\n'):
        l = blk.splitlines(); a, b = l[1].split(' --> ')
        ts = lambda s: (lambda h, m, r: int(h) * 3600 + int(m) * 60 + float(r.replace(',', '.')))(*s.split(':'))
        out.append((ts(a), ts(b), ' '.join(l[2:])))
    return out
subs = srt(os.path.join(ROOT, 'docs', 'video', 'hopla.en.srt'))
SUBF = font(40)
def sub_layer(text):
    lay = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
    words, lines, cur = text.split(), [], ''
    for w_ in words:
        t = (cur + ' ' + w_).strip()
        if d.textlength(t, font=SUBF) > 1500: lines.append(cur); cur = w_
        else: cur = t
    lines.append(cur); y = H - 70 - 56 * len(lines)
    for l in lines:
        tw = d.textlength(l, font=SUBF); x = (W - tw) / 2
        d.rounded_rectangle((x - 20, y - 6, x + tw + 20, y + 52), 12, fill=(0, 0, 0, 170)); d.text((x, y), l, font=SUBF, fill='white'); y += 56
    return lay
sub_cache = {}

# ---- music: soft pad + arpeggio, I-V-vi-IV in C, 84 bpm
SR = 44100
def music(sec):
    n = int(sec * SR); t = np.arange(n) / SR; out = np.zeros(n)
    prog = [[60, 64, 67, 72], [55, 59, 62, 67], [57, 60, 64, 69], [53, 57, 60, 65]]
    bar = 60 / 84 * 4; f = lambda m: 440 * 2 ** ((m - 69) / 12)
    for i in range(int(sec / bar) + 1):
        ch = prog[i % 4]; s0 = int(i * bar * SR); s1 = min(n, int((i + 1) * bar * SR) + SR)
        if s0 >= n: break
        tt = np.arange(s1 - s0) / SR; env = np.minimum(1, tt / 1.2) * np.exp(-np.maximum(0, tt - bar) * 3)
        for m in ch[:3]:
            out[s0:s1] += 0.05 * env * (np.sin(2 * np.pi * f(m) * tt) + 0.3 * np.sin(2 * np.pi * f(m) * 2.003 * tt))
        out[s0:s1] += 0.06 * env * np.sin(2 * np.pi * f(ch[0] - 24) * tt)
        for k in range(8):  # arpeggio, eighth notes
            a0 = s0 + int(k * bar / 8 * SR); a1 = min(n, a0 + int(0.9 * SR))
            if a0 >= n: break
            ta = np.arange(a1 - a0) / SR; m = ch[[0, 1, 2, 3, 2, 1, 2, 3][k]] + 12
            out[a0:a1] += 0.035 * np.exp(-ta * 4) * np.sin(2 * np.pi * f(m) * ta) * (1 if i > 0 else min(1, k / 8))
    for dly, g in ((0.31, .35), (0.53, .25), (0.79, .15)):  # simple echo
        d_ = int(dly * SR); out[d_:] += g * out[:-d_]
    fade = np.ones(n); fi, fo = int(2 * SR), int(4 * SR); fade[:fi] = np.linspace(0, 1, fi); fade[-fo:] = np.linspace(1, 0, fo)
    out = out * fade; out = out / np.max(np.abs(out)) * 0.5
    return (np.stack([out, np.roll(out, 300)], 1) * 32767).astype('<i2')

def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    wav = OUT + '.wav'
    with wave.open(wav, 'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(music(DUR).tobytes())
    ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                          '-i', wav, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', OUT], stdin=subprocess.PIPE)
    big = [(a, b, im.resize((int(W * 1.06), int(H * 1.06)), Image.LANCZOS)) for a, b, im in scenes]
    def frame_at(i, t):
        a, b, im = big[i]; p = (t - a) / (b - a); z = 1.06 - 0.06 * p if i % 2 else 1.0 + 0.06 * p
        cw, ch = W * z / 1.06 * 1.06, H * z
        cw, ch = int(W * z), int(H * z); x = (im.width - cw) // 2; y = (im.height - ch) // 2
        return im.crop((x, y, x + cw, y + ch)).resize((W, H), Image.BILINEAR)
    for k in range(int(DUR * FPS)):
        t = k / FPS; i = max(j for j, s in enumerate(scenes) if s[0] <= t)
        fr = frame_at(i, t)
        if i + 1 < len(scenes) and t > scenes[i][1] - 0.6:
            fr = Image.blend(fr, frame_at(i + 1, scenes[i + 1][0]), (t - (scenes[i][1] - 0.6)) / 0.6)
        if t < 0.8: fr = Image.blend(Image.new('RGB', (W, H)), fr, t / 0.8)
        if t > DUR - 1.5: fr = Image.blend(fr, Image.new('RGB', (W, H)), (t - (DUR - 1.5)) / 1.5)
        s = next((x for x in subs if x[0] <= t < x[1]), None)
        if s:
            if s[2] not in sub_cache: sub_cache[s[2]] = sub_layer(s[2])
            fr = fr.convert('RGBA'); fr.alpha_composite(sub_cache[s[2]]); fr = fr.convert('RGB')
        ff.stdin.write(fr.tobytes())
        if k % 300 == 0: print(f'{t:.0f}s', flush=True)
    ff.stdin.close(); ff.wait(); os.remove(wav); print('done', OUT)

if __name__ == '__main__': main()
