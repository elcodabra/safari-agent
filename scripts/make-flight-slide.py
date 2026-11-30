"""Gallery-style slide: Hopla doing a flight search in mobile Safari (no personal data)."""
import os
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SF = '/System/Library/Fonts/SFNS.ttf'
f = lambda s: ImageFont.truetype(SF, s)
W, H = 1500, 1000
im = Image.new('RGB', (W, H), (14, 11, 20)); d = ImageDraw.Draw(im)
d.text((70, 340), 'It does the work', font=f(60), fill='white')
for i, l in enumerate(['Route and date come from your goal.', 'Hopla searches and compares prices.', 'No personal data. Buying stays yours.']):
    d.text((70, 430 + 44 * i), l, font=f(30), fill=(200, 195, 215))
# phone
px, py, pw, ph = 1035, 50, 415, 900
mask = Image.new('L', (W, H)); ImageDraw.Draw(mask).rounded_rectangle((px, py, px + pw, py + ph), 60, fill=255)
ph_im = Image.new('RGB', (W, H), (243, 245, 248)); p = ImageDraw.Draw(ph_im)
BLUE = (51, 119, 245)
p.rectangle((px, py, px + pw, py + 330), fill=BLUE)
p.text((px + 50, py + 26), '9:41', font=f(19), fill='white'); p.rounded_rectangle((px + 348, py + 30, px + 377, py + 42), 4, fill='white')
p.rounded_rectangle((px + 20, py + 62, px + pw - 20, py + 96), 12, fill=(80, 140, 250)); p.text((px + 130, py + 69), 'aviasales.com', font=f(17), fill='white')
p.text((px + 22, py + 112), 'aviasales', font=f(30), fill='white')
x0, x1 = px + 20, px + pw - 20
def field(y, label, val, hl=False):
    p.rounded_rectangle((x0, y, x1, y + 52), 12, fill='white', outline=(255, 120, 90) if hl else None, width=3)
    p.text((x0 + 16, y + 6), label, font=f(12), fill=(130, 140, 155)); p.text((x0 + 16, y + 22), val, font=f(19), fill=(20, 24, 32))
field(py + 160, 'FROM', 'Madrid  MAD'); field(py + 218, 'TO', 'Barcelona  BCN'); field(py + 276, 'DEPARTURE', 'Tue, December 15', hl=True)
# results
y = py + 350; p.text((x0, y), 'Madrid → Barcelona · Tue 15 Dec', font=f(17), fill=(20, 24, 32)); y += 34
rows = [('Vueling', '07:05 → 08:20', '1h 15m · direct', '$43', True), ('Iberia', '09:30 → 10:45', '1h 15m · direct', '$58', False), ('Ryanair', '14:10 → 15:25', '1h 15m · direct', '$61', False)]
for a, t, dur, pr, best in rows:
    p.rounded_rectangle((x0, y, x1, y + 78), 14, fill='white', outline=(40, 180, 90) if best else (225, 228, 235), width=3 if best else 1)
    p.text((x0 + 16, y + 10), a, font=f(15), fill=(110, 118, 130)); p.text((x0 + 16, y + 32), t, font=f(20), fill=(20, 24, 32)); p.text((x0 + 16, y + 56), dur, font=f(13), fill=(110, 118, 130))
    p.text((x1 - 16 - p.textlength(pr, font=f(24)), y + 22), pr, font=f(24), fill=(20, 24, 32))
    if best: p.rounded_rectangle((x1 - 92, y - 12, x1 - 10, y + 12), 10, fill=(40, 180, 90)); p.text((x1 - 82, y - 9), 'Cheapest', font=f(13), fill='white')
    y += 92
# step log
sy = py + ph - 250
p.rounded_rectangle((x0, sy, x1, sy + 135), 20, fill=(24, 22, 30))
steps = [('From ← goal: Madrid', '0.4 s'), ('To ← goal: Barcelona', '0.5 s'), ('Date ← goal: Tue 15 Dec', '0.9 s'), ('Cheapest: $43 of 3 compared', '0.1 s')]
for i, (s, t) in enumerate(steps):
    cy = sy + 16 + 29 * i; p.ellipse((x0 + 16, cy, x0 + 36, cy + 20), fill=(48, 200, 90)); p.text((x0 + 46, cy), s, font=f(16), fill=(225, 225, 235)); p.text((x1 - 50, cy + 2), t, font=f(13), fill=(150, 150, 160))
by = sy + 150
p.rounded_rectangle((x0, by, x1, by + 70), 35, fill=(16, 14, 20))
p.ellipse((x0 + 12, by + 12, x0 + 58, by + 58), fill=(240, 100, 150)); p.text((x0 + 72, by + 12), 'Your turn: pick and pay', font=f(19), fill='white')
p.text((x0 + 72, by + 40), '● On device · 4 steps · nothing bought', font=f(13), fill=(48, 200, 90))
im.paste(ph_im, (0, 0), mask)
out = os.path.join(ROOT, 'docs', 'video', 'flight-phone.jpg'); im.save(out, quality=92); print(out)
