from PIL import Image, ImageDraw
for n in (192, 512):
    im = Image.new('RGB', (n, n), '#022c22'); d = ImageDraw.Draw(im)
    p = lambda *a: [(x * n, y * n) for x, y in a]
    d.polygon(p((.5,.2),(.76,.78),(.64,.78),(.5,.43),(.36,.78),(.24,.78)), fill='white')
    d.rectangle([.38*n,.60*n,.62*n,.68*n], fill='#34d399')
    im.save(f'public/icon-{n}.png')
