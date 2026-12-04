# Une las capturas de shots/ en una hoja de contactos.
import glob, sys
from PIL import Image
pat = sys.argv[1] if len(sys.argv) > 1 else 'shots/[0-7]_*.png'
fs = sorted(glob.glob(pat))
ims = [Image.open(f).convert('RGB') for f in fs]
w, h = ims[0].size
s = 720 / w
ims = [im.resize((720, int(h * s))) for im in ims]
H = ims[0].size[1]
W = Image.new('RGB', (1440, H * ((len(ims) + 1) // 2)))
for i, im in enumerate(ims): W.paste(im, ((i % 2) * 720, (i // 2) * H))
W.save('shots/sheet.jpg', quality=88)
print(len(ims))
