# Builds the "record, then write" version (/Reid3) from the main app, so fixes to the main app carry over.
# Run from the repo root:  python3 prep/simple/build.py
import re, pathlib, hashlib
src = pathlib.Path('prep/new/index.html').read_text()
shim = """<script>
  // Version C keeps its own saved answers (prefixed "r3:"), started from a copy of version A's, so the versions never mix.
  (function () { try {
    const P = 'r3:', S = Storage.prototype, g = S.getItem, s = S.setItem, r = S.removeItem;
    if (!g.call(localStorage, P + '__copied')) { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && !k.startsWith(P) && !k.startsWith('ai:')) s.call(localStorage, P + k, g.call(localStorage, k)); } s.call(localStorage, P + '__copied', '1'); }
    S.getItem = function (k) { return g.call(this, P + k); }; S.setItem = function (k, v) { return s.call(this, P + k, v); }; S.removeItem = function (k) { return r.call(this, P + k); };
  } catch (e) { /* storage off: nothing to keep apart */ } })();
</script>"""
out = src.replace('<head>', '<head>\n' + shim, 1)
out = out.replace("indexedDB.open('wellheard-audio'", "indexedDB.open('wellheard-r3-audio'").replace("indexedDB.open('wellheard-papers'", "indexedDB.open('wellheard-r3-papers'")
out = out.replace('/prep/new/manifest.webmanifest', '/prep/simple/manifest.webmanifest')   # the home-screen icon opens /Reid3, not /Reid
out = re.sub(r'<title>(.*?)</title>', r'<title>\1 · Version C</title>', out, count=1)
v = hashlib.md5(pathlib.Path('prep/simple/simple.js').read_bytes()).hexdigest()[:8]
out = out.replace('</body>', f'<script src="/prep/simple/simple.js?v={v}"></script>\n</body>', 1)
pathlib.Path('prep/simple/index.html').write_text(out)
print('built prep/simple/index.html')
