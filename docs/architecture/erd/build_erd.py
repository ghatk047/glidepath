#!/usr/bin/env python3
"""Builds glidepath-erd.dot and glidepath-erd.html from schema.json. Needs Graphviz (`dot`).

Refresh (from the repo root, read-only against the running database):
  docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' glidepath-db-1 \
    psql -U postgres -d glidepath -XAtq < docs/architecture/erd/schema.sql > docs/architecture/erd/schema.json
  python3 docs/architecture/erd/build_erd.py
"""
import html, json, pathlib, subprocess

HERE = pathlib.Path(__file__).parent
schema = json.loads((HERE / "schema.json").read_text())
DELETE = {"a": "no action", "r": "restrict", "c": "cascade", "n": "set null", "d": "set default"}
esc = html.escape


def node_id(s, t):
    return f"{s}__{t}"


def table(t):
    pk = set(t["pk"] or [])
    fk = {c for f in schema["fks"] if (f["fs"], f["from"]) == (t["s"], t["t"]) for c in f["cols"]}
    tenant = any(c["n"] == "tenant_id" for c in t["cols"])
    head = "#6b7280" if t["s"] == "pgboss" else "#1d4ed8" if tenant else "#0f766e"
    name = t["t"] if t["s"] == "public" else f'{t["s"]}.{t["t"]}'
    rows = [f'<TR><TD COLSPAN="3" BGCOLOR="{head}"><FONT COLOR="white" POINT-SIZE="13"><B>{esc(name)}</B>'
            f'{"  · RLS" if t["rls"] else ""}</FONT></TD></TR>']
    for c in t["cols"]:
        mark = " ".join(m for m, on in (("PK", c["n"] in pk), ("FK", c["n"] in fk)) if on)
        label = f'<B>{esc(c["n"])}</B>' if c["n"] in pk else esc(c["n"])
        kind = esc(c["y"].replace("timestamp with time zone", "timestamptz")) + ("" if c["nn"] else " ?")
        rows.append(f'<TR><TD ALIGN="LEFT"><FONT COLOR="#b45309">{mark or " "}</FONT></TD>'
                    f'<TD ALIGN="LEFT">{label}</TD><TD ALIGN="LEFT"><FONT COLOR="#6b7280">{kind}</FONT></TD></TR>')
    for u in t["uq"] or []:
        rows.append(f'<TR><TD COLSPAN="3" ALIGN="LEFT"><FONT COLOR="#6b7280">{esc(u)}</FONT></TD></TR>')
    return (f'"{node_id(t["s"], t["t"])}" [id="{node_id(t["s"], t["t"])}", label=<<TABLE BORDER="1" CELLBORDER="0" '
            f'CELLSPACING="0" CELLPADDING="3" BGCOLOR="white" COLOR="#9ca3af">{"".join(rows)}</TABLE>>];')


def stagger(f):
    """Spread the many tables that hang off one parent (and nothing else) over three columns."""
    plain = [g for g in schema["fks"] if not (g["to"] == "tenant" and g["cols"] == ["tenant_id"])]
    leaves = sorted({g["from"] for g in plain if g["to"] == f["to"] and g["from"] != f["to"]
                     and not any(h["to"] == g["from"] and h["from"] != g["from"] for h in plain)})
    return 1 + leaves.index(f["from"]) % 3 if f["from"] in leaves else 1


def edge(i, f):
    tenant = f["to"] == "tenant" and f["cols"] == ["tenant_id"]
    label = f'{f["from"]}({", ".join(f["cols"])}) → {f["to"]}({", ".join(f["ref"])}), on delete {DELETE[f["del"]]}'
    attrs = [f'id="fk{i}"', f'class="{"tenantfk" if tenant else "fk"}"', f'tooltip="{label}"',
             "arrowtail=crow", "arrowhead=tee", "dir=both"]
    if tenant:
        attrs += ["constraint=false", 'color="#cbd5e1"', "penwidth=0.7"]
    else:
        attrs += ['color="#475569"', "penwidth=1.2"]
    if not tenant:
        attrs.append(f"minlen={stagger(f)}")
    return f'"{node_id(f["fs"], f["from"])}" -> "{node_id(f["ts"], f["to"])}" [{", ".join(attrs)}];'


public = [t for t in schema["tables"] if t["s"] == "public"]
boss = [t for t in schema["tables"] if t["s"] == "pgboss"]


def columns(tables, size):
    """Invisible chains so that tables with no layout-driving key spread over several columns."""
    tied = {node_id(f[a], f[b]) for f in schema["fks"] if not (f["to"] == "tenant" and f["cols"] == ["tenant_id"])
            for a, b in (("fs", "from"), ("ts", "to"))}
    loose = [node_id(t["s"], t["t"]) for t in tables if node_id(t["s"], t["t"]) not in tied]
    rows = len(loose) // size + 1
    return [f'"{a}" -> "{b}" [style=invis];' for i in range(rows) for a, b in zip(loose[i::rows], loose[i::rows][1:])]


dot = "\n".join([
    "digraph glidepath {",
    'graph [rankdir=LR, ranksep=1.4, nodesep=0.35, fontname="Helvetica", bgcolor="transparent"];',
    'node [shape=plain, fontname="Helvetica", fontsize=11];',
    'edge [fontname="Helvetica"];',
    *[table(t) for t in public],
    'subgraph cluster_pgboss { label="pgboss (job queue library)"; color="#9ca3af"; style=dashed;',
    *[table(t) for t in boss],
    *columns(boss, 4),
    "}",
    *columns(public, 4),
    '"pgboss__job" -> "public__app_user" [style=invis];',
    *[edge(i, f) for i, f in enumerate(schema["fks"])],
    "}",
])
(HERE / "glidepath-erd.dot").write_text(dot + "\n")
svg = subprocess.run(["dot", "-Tsvg"], input=dot, capture_output=True, text=True, check=True).stdout
svg = svg[svg.index("<svg"):].replace("<svg ", '<svg id="erd" ', 1)

links = {node_id(t["s"], t["t"]): (t["t"] if t["s"] == "public" else f'pgboss.{t["t"]}') for t in schema["tables"]}
fks = [[node_id(f["fs"], f["from"]), node_id(f["ts"], f["to"])] for f in schema["fks"]]
page = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Glidepath ERD</title>
<style>
html,body{margin:0;height:100%;overflow:hidden;display:flex;flex-direction:column;font:13px Helvetica,Arial,sans-serif;background:#f8fafc;color:#0f172a}
#bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:8px 12px;background:#fff;border-bottom:1px solid #e2e8f0}
#view{flex:1;min-height:0;cursor:grab}
#erd{width:100%;height:100%;display:block;user-select:none}
.node{cursor:pointer}
.picked .node,.picked .edge{opacity:.12}
.picked .node.on,.picked .edge.on{opacity:1}
.picked .edge.on path{stroke:#dc2626;stroke-width:2.5}
.picked .edge.on polygon,.picked .edge.on polyline{stroke:#dc2626}
.notenant .edge.tenantfk{display:none}
</style></head><body>
<div id="bar"><b>Glidepath database</b><span>__COUNTS__</span>
<button id="in">+</button><button id="out">−</button><button id="fit">Fit all</button>
<input id="find" list="names" placeholder="Jump to table"><datalist id="names"></datalist>
<label><input type="checkbox" id="tenants"> show tenant_id links</label>
<span>Scroll to zoom, drag to move, click a table to trace its links. Blue = per tenant, green = shared, grey = job queue, ? = nullable.</span></div>
<div id="view">__SVG__</div>
<script>
const svg = document.getElementById('erd'), view = document.getElementById('view');
const links = __LINKS__, fks = __FKS__;
const full = svg.getAttribute('viewBox').split(/\\s+/).map(Number);
svg.removeAttribute('width'); svg.removeAttribute('height');
let box = full.slice();
const apply = () => svg.setAttribute('viewBox', box.join(' '));
const point = (x, y) => { const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM().inverse()); return [p.x, p.y]; };
const middle = () => { const r = view.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
function zoom(k, x, y) {
  const [px, py] = point(x, y);
  box = [px - (px - box[0]) * k, py - (py - box[1]) * k, box[2] * k, box[3] * k]; apply();
}
view.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0015), e.clientX, e.clientY); }, { passive: false });
let drag = null, moved = false;
view.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; moved = false; });
window.addEventListener('pointerup', () => { drag = null; });
window.addEventListener('pointermove', e => {
  if (!drag) return;
  if (Math.abs(e.clientX - drag[0]) + Math.abs(e.clientY - drag[1]) > 2) moved = true;
  const a = point(drag[0], drag[1]), b = point(e.clientX, e.clientY);
  box[0] -= b[0] - a[0]; box[1] -= b[1] - a[1]; drag = [e.clientX, e.clientY]; apply();
});
document.getElementById('in').onclick = () => zoom(0.7, ...middle());
document.getElementById('out').onclick = () => zoom(1.4, ...middle());
document.getElementById('fit').onclick = () => { box = full.slice(); apply(); pick(null); };
document.getElementById('tenants').onchange = e => document.body.classList.toggle('notenant', !e.target.checked);
document.body.classList.add('notenant');
function pick(id) {
  svg.querySelectorAll('.on').forEach(n => n.classList.remove('on'));
  svg.classList.toggle('picked', !!id);
  if (!id) return;
  const near = new Set([id]);
  fks.forEach(([a, b], i) => {
    if (a !== id && b !== id) return;
    const e = document.getElementById('fk' + i);
    if (getComputedStyle(e).display === 'none') return;
    e.classList.add('on'); near.add(a); near.add(b);
  });
  near.forEach(n => document.getElementById(n).classList.add('on'));
}
view.addEventListener('click', e => { if (!moved) { const n = e.target.closest('.node'); pick(n ? n.id : null); } });
const names = document.getElementById('names');
Object.values(links).sort().forEach(n => names.appendChild(new Option(n)));
document.getElementById('find').onchange = e => {
  const id = Object.keys(links).find(k => links[k] === e.target.value);
  if (!id) return;
  const n = document.getElementById(id), r = n.getBoundingClientRect();
  const a = point(r.left, r.top), b = point(r.right, r.bottom);
  const w = Math.max((b[0] - a[0]) * 3, 700), h = Math.max((b[1] - a[1]) * 1.4, 400);
  box = [(a[0] + b[0] - w) / 2, (a[1] + b[1] - h) / 2, w, h]; apply(); pick(id);
};
</script></body></html>
"""
counts = f'{len(public)} app tables · {len(boss)} queue tables · {len(schema["fks"])} foreign keys'
page = (page.replace("__COUNTS__", counts).replace("__LINKS__", json.dumps(links))
        .replace("__FKS__", json.dumps(fks)).replace("__SVG__", svg))
(HERE / "glidepath-erd.html").write_text(page)
print(counts, "| nodes", svg.count('class="node"'), "| edges", svg.count('class="edge'))
