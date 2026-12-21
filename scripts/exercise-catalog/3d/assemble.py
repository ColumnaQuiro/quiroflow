"""Turn one exercise's rendered poses into the catalogue's two files.

  python3 assemble.py JOB.json RENDER_DIR OUT_DIR

<slug>.jpg is the poster: the key pose over a faint copy of the start, as the
flat drawings had it. <slug>.mp4 is the loop, frames in the job's order."""
import json
import os
import subprocess
import sys

from PIL import Image, ImageDraw

job = json.load(open(sys.argv[1]))
src, out = sys.argv[2], sys.argv[3]
meta = json.load(open(os.path.join(src, 'meta.json')))
slug = job['slug']
RING, EMPTY, FILL = (205, 208, 220), (246, 246, 248), (170, 165, 241)


def breath(im, items):
    """The breathing guide: a ring that fills as the person breathes in."""
    if not items:
        return im
    W_, H_ = im.size
    ss = 3
    big = im.resize((W_ * ss, H_ * ss))
    d = ImageDraw.Draw(big)
    for b in items:
        cx, cy, r = b['x'] * W_ * ss, b['y'] * H_ * ss, b['r'] * W_ * ss
        for rr, col in ((r, RING), (r * 0.94, EMPTY), (r * (0.25 + 0.69 * b['fill']), FILL)):
            d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=col)
    return big.resize((W_, H_), Image.LANCZOS)


def ffmpeg():
    import shutil
    exe = shutil.which('ffmpeg')
    if exe:
        return exe
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


os.makedirs(out, exist_ok=True)
key = Image.open(os.path.join(src, 'key.png')).convert('RGB')
start = Image.open(os.path.join(src, 'start.png')).convert('RGB')
mask = Image.open(os.path.join(src, 'mask.png')).split()[-1]
poster = Image.blend(key, start, 0.22)
poster.paste(key, (0, 0), mask)
poster = breath(poster, meta['breath'].get('key'))
poster.save(os.path.join(out, slug + '.jpg'), quality=84, optimize=True, progressive=True)

W_, H_ = key.size
cmd = [ffmpeg(), '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W_}x{H_}', '-r', str(job['fps']), '-i', '-',
       '-c:v', 'libx264', '-preset', 'slow', '-crf', os.environ.get('CRF', '28'), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an',
       os.path.join(out, slug + '.mp4')]
proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
cache = {}
for i in job['order']:
    if i not in cache:
        cache.clear()
        im = Image.open(os.path.join(src, 'frames', '%04d.png' % i)).convert('RGB')
        cache[i] = breath(im, meta['breath'].get(str(i))).tobytes()
    proc.stdin.write(cache[i])
proc.stdin.close()
if proc.wait() != 0:
    raise SystemExit('ffmpeg failed on ' + slug)
print(slug, os.path.getsize(os.path.join(out, slug + '.mp4')) // 1024, 'KB')
