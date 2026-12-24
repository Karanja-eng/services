
"""fundi_rag core v1 - hybrid retrieval over a prebuilt pack (SQLite FTS5 BM25 + dense vectors + dependency edges).
Deps: stdlib + numpy. fastembed optional (falls back to BM25-only). Do not edit logic; paths are the caller's job."""
import json, re, sqlite3, threading
from collections import Counter
import numpy as np

SCHEMA = """
CREATE TABLE chunks(ord INTEGER PRIMARY KEY, chunk_id TEXT UNIQUE, dataset TEXT, rid TEXT, layer TEXT, kind TEXT,
  standard TEXT, topic TEXT, title TEXT, source_ref TEXT, brief TEXT, text TEXT, payload TEXT, dup_group TEXT);
CREATE VIRTUAL TABLE fts USING fts5(chunk_id UNINDEXED, title, text, topic, tokenize='porter unicode61');
CREATE TABLE edges(src TEXT, dst TEXT);
CREATE TABLE emb(ord INTEGER PRIMARY KEY, vec BLOB);
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
CREATE INDEX ix_e_src ON edges(src);
CREATE INDEX ix_e_dst ON edges(dst);
"""
_STOP = set("a an the of to for in on at by with and or is are be as it its this that what how do does did can should shall from into than then which when where".split())

class RagIndex:
    def __init__(self, db_path, dense=True, embed_cache=None):
        self.db = sqlite3.connect(db_path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self._lk = threading.RLock()
        self._emb, self._cache, self.dense_error = None, embed_cache, None
        self.meta = {r[0]: r[1] for r in self.db.execute("SELECT k,v FROM meta")}
        self.row, ids = {}, []
        for r in self.db.execute("SELECT chunk_id,dataset,layer,kind,standard,topic,title,source_ref,brief,dup_group FROM chunks ORDER BY ord"):
            d = {k: r[k] for k in r.keys()}
            cid = d.pop("chunk_id"); self.row[cid] = d; ids.append(cid)
        self.ids = ids
        self._pos = {c: i for i, c in enumerate(ids)}
        self.layer = np.array([self.row[c]["layer"] for c in ids])
        self.kind = np.array([self.row[c]["kind"] for c in ids])
        self.standard = np.array([self.row[c]["standard"] for c in ids])
        self.group = [self.row[c]["dup_group"] for c in ids]
        self.mat = None
        if dense:
            ev = self.db.execute("SELECT vec FROM emb ORDER BY ord").fetchall()
            if ev: self.mat = np.vstack([np.frombuffer(r[0], dtype=np.float32) for r in ev])

    # ---- internals
    def _mask(self, layer, kind, standard):
        m = np.ones(len(self.ids), dtype=bool)
        if layer: m &= (self.layer == layer.upper())
        if kind: m &= (self.kind == kind.lower())
        if standard: m &= (self.standard == standard.upper())
        return m

    @staticmethod
    def _fts_query(q):
        seen = []
        for t in re.findall(r"[A-Za-z0-9][A-Za-z0-9._/-]*", q):
            t = t.strip("._/-").lower()
            if len(t) > 1 and t not in _STOP and t not in seen: seen.append(t)
        return " OR ".join('"%s"' % t.replace('"', "") for t in seen[:24])

    def _sparse(self, q, pool):
        fq = self._fts_query(q)
        if not fq: return []
        try:
            with self._lk:
                rows = self.db.execute("SELECT chunk_id FROM fts WHERE fts MATCH ? ORDER BY bm25(fts,0.0,6.0,1.0,2.0) LIMIT ?", (fq, pool)).fetchall()
        except sqlite3.OperationalError:
            return []
        return [r[0] for r in rows]

    def _qvec(self, q):
        with self._lk:
            if self._emb is None:
                from fastembed import TextEmbedding
                kw = {"cache_dir": self._cache} if self._cache else {}
                self._emb = TextEmbedding(model_name=self.meta["embed_model"], **kw)
        v = np.asarray(next(iter(self._emb.query_embed([q]))), dtype=np.float32)
        return v / max(float(np.linalg.norm(v)), 1e-9)

    def _dense(self, q, mask, pool):
        s = np.where(mask, self.mat @ self._qvec(q), -9.0)
        idx = [i for i in np.argsort(-s)[:pool] if s[i] > -8.0]
        return [self.ids[i] for i in idx], {self.ids[i]: float(s[i]) for i in idx}

    # ---- public API
    def search(self, query, k=5, layer=None, kind=None, standard=None, mode="hybrid"):
        query = (query or "").strip()[:1000]
        if not query or not self.ids: return []
        mask = self._mask(layer, kind, standard)
        pool = 600 if (layer or kind or standard) else 150
        sp = [c for c in self._sparse(query, pool) if mask[self._pos[c]]] if mode in ("hybrid", "bm25") else []
        dn, dsc = [], {}
        if mode in ("hybrid", "dense") and self.mat is not None:
            try: dn, dsc = self._dense(query, mask, pool)
            except Exception as e: self.dense_error = str(e)[:200]
        fused = {}
        for lst in (sp, dn):
            for r, c in enumerate(lst): fused[c] = fused.get(c, 0.0) + 1.0 / (61 + r)
        out, seen = [], set()
        for c in sorted(fused, key=fused.get, reverse=True):
            g = self.group[self._pos[c]]
            if g in seen: continue
            seen.add(g); out.append(c)
            if len(out) >= max(1, min(int(k), 20)): break
        return [dict(chunk_id=c, score=round(fused[c], 5), dense=round(dsc.get(c, 0.0), 4),
                     bm25_rank=(sp.index(c) + 1 if c in sp else None), **self.row[c]) for c in out]

    def expand(self, ids, limit=6):
        ids = list(ids)
        if not ids: return []
        with self._lk:
            rows = self.db.execute("SELECT dst, COUNT(*) n FROM edges WHERE src IN (%s) GROUP BY dst ORDER BY n DESC LIMIT ?" % ",".join("?" * len(ids)), (*ids, limit + len(ids))).fetchall()
        return [r[0] for r in rows if r[0] not in ids and r[0] in self.row][:limit]

    def used_by(self, chunk_id, layer="WORKED", limit=5):
        with self._lk:
            rows = self.db.execute("SELECT src FROM edges WHERE dst=?", (chunk_id,)).fetchall()
        out = [r[0] for r in rows if r[0] in self.row and (not layer or self.row[r[0]]["layer"] == layer.upper())]
        return out[:limit]

    def get(self, chunk_id):
        with self._lk:
            r = self.db.execute("SELECT * FROM chunks WHERE chunk_id=?", (chunk_id,)).fetchone()
            if not r: return None
            d = dict(r); d["payload"] = json.loads(d["payload"]); d.pop("ord", None); d.pop("text", None)
            d["depends_on"] = [x[0] for x in self.db.execute("SELECT dst FROM edges WHERE src=?", (chunk_id,))]
        return d

    def context(self, query, k=4, budget=6000, expand=True, **filters):
        hits = self.search(query, k=k, **filters)
        extra = self.expand([h["chunk_id"] for h in hits]) if expand else []
        parts, used, total = [], [], 0
        def add(cid, tag):
            nonlocal total
            r = self.row[cid]
            blk = "[%s] %s | %s | %s | %s\n%s\n%s" % (cid, r["kind"], r["standard"], r["source_ref"], tag, r["title"], r["brief"])
            if total + len(blk) > budget: return False
            parts.append(blk); used.append(cid); total += len(blk) + 2
            return True
        for h in hits:
            if not add(h["chunk_id"], "match"): break
        for c in extra:
            if not add(c, "depends"): break
        return dict(context="\n\n".join(parts), hits=hits, expanded=[c for c in extra if c in used],
                    chunk_ids_used=used, version=self.meta.get("version"))

    def facets(self):
        return dict(layer=dict(Counter(self.layer.tolist())), kind=dict(Counter(self.kind.tolist())),
                    standard=dict(Counter(self.standard.tolist())))

    def health(self):
        return dict(version=self.meta.get("version"), chunks=len(self.ids), embed_model=self.meta.get("embed_model"),
                    dense=self.mat is not None and self.dense_error is None, dense_error=self.dense_error)
