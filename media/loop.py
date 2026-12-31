# Packs the frames as one animated picture, folding frames that did not change into one longer one. Keeps a still beside it,
# for people who asked for less motion.
import glob, os, subprocess, sys
from PIL import Image
folder, out, ms, poster = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
files = sorted(glob.glob(folder + "*.png")); args = []; held = 0; last = None
for f in files + [None]:
    data = open(f, "rb").read() if f else None
    if last and data == last[1]: held += 1; continue
    if last: args += ["-d", str(ms * (held + 1)), last[0]]
    last, held = (f, data), 0
subprocess.run(["img2webp", "-loop", "0", "-lossy", "-q", os.environ.get("Q", "82"), "-m", "4", *args, "-o", out], check=True, stdout=subprocess.DEVNULL)
Image.open(files[poster]).convert("RGB").save(out.replace(".webp", "-still.png"), optimize=True)
print(os.path.basename(out), round(os.path.getsize(out) / 1024), "KB,", len(files), "frames")
