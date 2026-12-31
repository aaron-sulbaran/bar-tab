"""Draws Bar Tab's own printer alphabet and writes two fonts: BarTab-Narrow.ttf and BarTab-Wide.ttf.
Every letter is a 5 by 7 matrix. It is doubled, and each diagonal gets half dots so it steps smoothly, the way
old terminals and till printers did it. Wide is the same letter at twice the width, as a printer's double width mode.
Run: uv run --with fonttools python font.py"""
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
G = {
"A":"01110 10001 10001 11111 10001 10001 10001","B":"11110 10001 10001 11110 10001 10001 11110","C":"01110 10001 10000 10000 10000 10001 01110",
"D":"11110 10001 10001 10001 10001 10001 11110","E":"11111 10000 10000 11110 10000 10000 11111","F":"11111 10000 10000 11110 10000 10000 10000",
"G":"01110 10001 10000 10011 10001 10001 01111","H":"10001 10001 10001 11111 10001 10001 10001","I":"01110 00100 00100 00100 00100 00100 01110",
"J":"00111 00010 00010 00010 00010 10010 01100","K":"10001 10010 10100 11000 10100 10010 10001","L":"10000 10000 10000 10000 10000 10000 11111",
"M":"10001 11011 10101 10101 10001 10001 10001","N":"10001 11001 11001 10101 10011 10011 10001","O":"01110 10001 10001 10001 10001 10001 01110",
"P":"11110 10001 10001 11110 10000 10000 10000","Q":"01110 10001 10001 10001 10101 10010 01101","R":"11110 10001 10001 11110 10100 10010 10001",
"S":"01111 10000 10000 01110 00001 00001 11110","T":"11111 00100 00100 00100 00100 00100 00100","U":"10001 10001 10001 10001 10001 10001 01110",
"V":"10001 10001 10001 10001 01010 01010 00100","W":"10001 10001 10001 10101 10101 11011 10001","X":"10001 10001 01010 00100 01010 10001 10001",
"Y":"10001 10001 01010 00100 00100 00100 00100","Z":"11111 00001 00010 00100 01000 10000 11111",
"0":"01110 10001 10001 10001 10001 10001 01110","1":"00100 01100 00100 00100 00100 00100 01110","2":"01110 10001 00001 00110 01000 10000 11111",
"3":"01110 10001 00001 00110 00001 10001 01110","4":"00010 00110 01010 10010 11111 00010 00010","5":"11111 10000 11110 00001 00001 10001 01110",
"6":"01110 10000 10000 11110 10001 10001 01110","7":"11111 00001 00010 00010 00100 00100 00100","8":"01110 10001 10001 01110 10001 10001 01110",
"9":"01110 10001 10001 01111 00001 00001 01110",
".":"00000 00000 00000 00000 00000 01100 01100",",":"00000 00000 00000 00000 01100 00100 01000",":":"00000 01100 01100 00000 01100 01100 00000",
"%":"11001 11001 00010 00100 01000 10011 10011","$":"00100 01111 10100 01110 00101 11110 00100","-":"00000 00000 00000 11111 00000 00000 00000",
"/":"00001 00001 00010 00100 01000 10000 10000","+":"00000 00100 00100 11111 00100 00100 00000","?":"01110 10001 00001 00110 00100 00000 00100",
"!":"00100 00100 00100 00100 00100 00000 00100","'":"00100 00100 01000 00000 00000 00000 00000","&":"01100 10010 10100 01000 10101 10010 01101",
"(":"00010 00100 01000 01000 01000 00100 00010",")":"01000 00100 00010 00010 00010 00100 01000","#":"01010 01010 11111 01010 11111 01010 01010",
"*":"00000 00100 10101 01110 10101 00100 00000","=":"00000 00000 11111 00000 11111 00000 00000","_":"00000 00000 00000 00000 00000 00000 11111",
"@":"01110 10001 10111 10101 10111 10000 01110","x":"","{":"00110 00100 00100 01000 00100 00100 00110","}":"01100 00100 00100 00010 00100 00100 01100","…":"00000 00000 00000 00000 00000 00000 10101",">":"01000 00100 00010 00001 00010 00100 01000","<":"00010 00100 01000 10000 01000 00100 00010",
}
del G["x"]
def double(rows):
    s=lambda r,c:0<=r<7 and 0<=c<5 and rows[r][c]=="1"
    out=[[s(r//2,c//2) for c in range(10)] for r in range(14)]
    for r in range(7):
        for c in range(5):
            if s(r,c): continue
            for dr in(-1,1):
                for dc in(-1,1):
                    if s(r+dr,c) and s(r,c+dc) and not s(r+dr,c+dc): out[r*2+(dr>0)][c*2+(dc>0)]=True
    return out
def outline(m,w,h,x0):
    """Walks the edge of the filled cells, so a letter is one clean shape with no seams."""
    H,W=len(m),len(m[0]);on=lambda r,c:0<=r<H and 0<=c<W and m[r][c];nxt={}
    for r in range(H):
        for c in range(W):
            if not on(r,c): continue
            for a,b,free in(((c,r),(c+1,r),not on(r-1,c)),((c+1,r),(c+1,r+1),not on(r,c+1)),((c+1,r+1),(c,r+1),not on(r+1,c)),((c,r+1),(c,r),not on(r,c-1))):
                if free: nxt.setdefault(a,[]).append(b)
    loops=[]
    while nxt:
        a=start=next(iter(nxt));p=[a];d=None
        while True:
            opts=nxt[a]
            b=opts[0] if len(opts)==1 or d is None else max(opts,key=lambda q:d[0]*(q[1]-a[1])-d[1]*(q[0]-a[0]))
            opts.remove(b)
            if not opts: del nxt[a]
            d=(b[0]-a[0],b[1]-a[1]);a=b
            if a==start: break
            p.append(a)
        keep=[q for i,q in enumerate(p) if (p[i-1][0]-q[0])*(p[(i+1)%len(p)][1]-q[1])!=(p[i-1][1]-q[1])*(p[(i+1)%len(p)][0]-q[0])]
        loops.append([(round(x0+x*w),round((H-y)*h)) for x,y in keep])
    return loops
def make(name,cell):
    w,h=cell/2,50;adv=cell*6;x0=cell/2;order=[".notdef","space"];cmap={32:"space",160:"space"};gl={};met={}
    e=TTGlyphPen(None).glyph();gl[".notdef"]=gl["space"]=e;met[".notdef"]=met["space"]=(round(adv),0)
    for ch,bits in G.items():
        n="u%04X"%ord(ch);order.append(n);cmap[ord(ch)]=n
        if ch.isalpha(): cmap[ord(ch.lower())]=n
        pen=TTGlyphPen(None)
        for loop in outline(double(bits.split()),w,h,x0):
            pen.moveTo(loop[0]);[pen.lineTo(q) for q in loop[1:]];pen.closePath()
        g=pen.glyph();gl[n]=g;met[n]=(round(adv),min((x for x,_ in g.coordinates),default=0))
    cmap[0x2019]=cmap[ord("'")]
    fb=FontBuilder(1000,isTTF=True);fb.setupGlyphOrder(order);fb.setupCharacterMap(cmap);fb.setupGlyf(gl);fb.setupHorizontalMetrics(met)
    fb.setupHorizontalHeader(ascent=800,descent=-200);fb.setupNameTable({"familyName":"BarTab "+name,"styleName":"Regular","copyright":"Drawn for Bar Tab, 2026"})
    fb.setupOS2(sTypoAscender=800,sTypoDescender=-200,usWinAscent=800,usWinDescent=200,sCapHeight=700,sxHeight=700);fb.setupPost(isFixedPitch=1);fb.save(f"BarTab-{name}.ttf")
if __name__=="__main__":
    make("Narrow",88);make("Wide",160)
