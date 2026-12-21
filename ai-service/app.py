"""
WasteLess AI — Python AI service
  Pandas       : turns raw daily logs into model features
  scikit-learn : Ridge (centralised), GradientBoosting / RandomForest (comparison, quantile ranges)
  NumPy        : federated averaging (FedAvg) with update clipping + optional DP noise
  Pillow/SciPy : logo background removal, trimming, icon + favicon generation
  Starlette + Uvicorn : web API (Starlette is the framework FastAPI is built on)

The Node.js backend owns the database and sends this service the data it needs; this service keeps no data.
Run:  uvicorn app:app --host 127.0.0.1 --port 8001
"""
import os
import base64
import io
import math

import numpy as np
import pandas as pd
import sklearn
from PIL import Image
from scipy import ndimage
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import Ridge
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

FEATURES = ["bias", "lag1", "lag7", "mean14", "mon", "tue", "wed", "thu", "fri", "sat", "event", "temp", "rain"]
DIM = len(FEATURES)
MAX_BODY = 40 * 1024 * 1024


# ----------------------------------------------------------------------------- features
def frame(series):
    """series: [{date, demand, event, temp, rain}] → DataFrame indexed by date (daily, gaps kept as NaN)."""
    if not series:
        return pd.DataFrame(columns=["demand", "event", "temp", "rain"])
    df = pd.DataFrame(series)
    df["date"] = pd.to_datetime(df["date"])
    df = df.set_index("date").sort_index()
    for c in ["demand", "event", "temp", "rain"]:
        if c not in df:
            df[c] = np.nan
    df = df[~df.index.duplicated(keep="last")]
    return df.asfreq("D")


def featurize(df):
    """Scale-free features: s = mean demand of the previous 7 days (needs ≥4 of them)."""
    d = df["demand"].astype(float)
    prev7 = d.shift(1).rolling(7, min_periods=4).mean()
    prev14 = d.shift(1).rolling(14, min_periods=4).mean()
    s = prev7
    lag1 = d.shift(1).fillna(s)
    lag7 = d.shift(7).fillna(s)
    X = pd.DataFrame(index=df.index)
    X["bias"] = 1.0
    X["lag1"] = lag1 / s
    X["lag7"] = lag7 / s
    X["mean14"] = prev14.fillna(s) / s
    dow = df.index.dayofweek  # Mon=0 … Sun=6
    for i, n in enumerate(["mon", "tue", "wed", "thu", "fri", "sat"]):
        X[n] = (dow == i).astype(float)
    X["event"] = df["event"].fillna(0).clip(0, 1).astype(float)
    X["temp"] = ((df["temp"].astype(float) - 30) / 10).clip(-2, 2).fillna(0)
    X["rain"] = (df["rain"].astype(float).clip(0, 30) / 30).fillna(0)
    y = d / s
    ok = s.notna() & (s > 0) & d.notna()
    return X[ok], y[ok], s[ok], d[ok]


def client_rows(client, test_days=14):
    """All items of one client → (train X, y, s, demand), (test …) split by time."""
    tr, te = [], []
    for item in client.get("items", []):
        X, y, s, d = featurize(frame(item.get("series", [])))
        if X.empty:
            continue
        cut = X.index.max() - pd.Timedelta(days=test_days - 1)
        m = X.index < cut
        tr.append((X[m], y[m], s[m], d[m]))
        te.append((X[~m], y[~m], s[~m], d[~m]))

    def cat(parts):
        if not parts:
            return np.zeros((0, DIM)), np.zeros(0), np.zeros(0), np.zeros(0)
        return (np.vstack([p[0].values for p in parts]), np.concatenate([p[1].values for p in parts]),
                np.concatenate([p[2].values for p in parts]), np.concatenate([p[3].values for p in parts]))
    return cat(tr), cat(te)


# ----------------------------------------------------------------------------- linear model + FedAvg
def init_w():
    w = np.zeros(DIM)
    w[0] = 1.0
    return w


def local_train(w0, X, y, epochs=3, lr=0.05, l2=1e-3, batch=32, seed=1):
    w = w0.copy()
    n = len(y)
    if n == 0:
        return w, 0.0
    rng = np.random.default_rng(seed)
    for _ in range(epochs):
        idx = rng.permutation(n)
        for b in range(0, n, batch):
            j = idx[b:b + batch]
            err = X[j] @ w - y[j]
            g = X[j].T @ err / len(j)
            g[1:] += l2 * w[1:]
            w -= lr * g
    return w, float(np.mean((X @ w - y) ** 2))


def evaluate(pred_ratio, s, demand, naive_ratio):
    pred = np.maximum(0, pred_ratio * s)
    n = max(1, len(demand))
    nz = demand > 0
    return {
        "n": int(len(demand)),
        "mae": float(np.abs(pred - demand).sum() / n),
        "mape": float(np.mean(np.abs(pred[nz] - demand[nz]) / demand[nz]) * 100) if nz.any() else None,
        "baseline_naive_mae": float(np.abs(naive_ratio * s - demand).sum() / n),
        "baseline_ma7_mae": float(np.abs(s - demand).sum() / n),
    }


def fedavg(clients, rounds=20, local_epochs=3, lr=0.05, dp_noise=0.0, clip_norm=5.0, test_days=14):
    data = [client_rows(c, test_days) for c in clients]
    active = [(tr, te) for tr, te in data if len(tr[1])]
    if not active:
        raise ValueError("no training data")
    rng = np.random.default_rng(7)
    w = init_w()
    history = []
    Xte = np.vstack([te[0] for _, te in active]); yte = np.concatenate([te[1] for _, te in active])
    ste = np.concatenate([te[2] for _, te in active]); dte = np.concatenate([te[3] for _, te in active])
    for r in range(1, rounds + 1):
        ups = []
        for i, (tr, _) in enumerate(active):
            wl, loss = local_train(w, tr[0], tr[1], local_epochs, lr, seed=r * 97 + i)
            if dp_noise > 0:  # clip the update and add Gaussian noise before it leaves the client
                delta = wl - w
                norm = np.linalg.norm(delta)
                if norm > clip_norm:
                    delta *= clip_norm / norm
                wl = w + delta + rng.normal(0, dp_noise * clip_norm / max(1, len(active)), DIM)
            ups.append((wl, len(tr[1]), loss))
        N = sum(n for _, n, _ in ups)
        w = sum(wl * (n / N) for wl, n, _ in ups)
        val = evaluate(Xte @ w, ste, dte, Xte[:, 2]) if len(dte) else {"mae": None}
        history.append({"round": r, "clients": len(ups), "samples": N, "train_loss": sum(l * n / N for _, n, l in ups), "val_mae": val["mae"]})
    Xtr = np.vstack([tr[0] for tr, _ in active]); ytr = np.concatenate([tr[1] for tr, _ in active])
    return w, float(np.sqrt(np.mean((Xtr @ w - ytr) ** 2))), evaluate(Xte @ w, ste, dte, Xte[:, 2]), history, int(len(ytr))


def centralised(clients, test_days=14):
    data = [client_rows(c, test_days) for c in clients]
    Xtr = np.vstack([d[0][0] for d in data]); ytr = np.concatenate([d[0][1] for d in data])
    Xte = np.vstack([d[1][0] for d in data]); yte = np.concatenate([d[1][1] for d in data])
    ste = np.concatenate([d[1][2] for d in data]); dte = np.concatenate([d[1][3] for d in data])
    model = Ridge(alpha=1e-2, fit_intercept=False).fit(Xtr, ytr)
    w = model.coef_.astype(float)
    return w, float(np.sqrt(np.mean((Xtr @ w - ytr) ** 2))), evaluate(Xte @ w, ste, dte, Xte[:, 2]), [], int(len(ytr))


# ----------------------------------------------------------------------------- forecasting
def forecast_item(w, sigma, item, days, buffer_sd):
    df = frame(item.get("series", []))
    future = {pd.Timestamp(f["date"]): f for f in item.get("future", [])}
    if df.empty:
        return []
    start = pd.Timestamp(item["start"]) if item.get("start") else df.index.max() + pd.Timedelta(days=1)
    out = []
    for k in range(days):
        day = start + pd.Timedelta(days=k)
        f = future.get(day, {})
        df.loc[day, ["demand", "event", "temp", "rain"]] = [np.nan, f.get("event", 0), f.get("temp"), f.get("rain")]
        df = df.asfreq("D")
        hist = df["demand"].astype(float)
        prev = hist[hist.index < day].tail(14)
        p7 = prev.tail(7).dropna()
        if len(p7) < 4 or p7.mean() <= 0:
            break
        s_ = p7.mean()
        row = np.zeros(DIM)
        row[0] = 1
        row[1] = (hist.get(day - pd.Timedelta(days=1), np.nan) if not np.isnan(hist.get(day - pd.Timedelta(days=1), np.nan)) else s_) / s_
        l7 = hist.get(day - pd.Timedelta(days=7), np.nan)
        row[2] = (l7 if not np.isnan(l7) else s_) / s_
        row[3] = prev.dropna().mean() / s_
        dw = day.dayofweek
        if dw < 6:
            row[4 + dw] = 1
        row[10] = 1 if f.get("event") else 0
        row[11] = 0 if f.get("temp") is None else float(np.clip((f["temp"] - 30) / 10, -2, 2))
        row[12] = 0 if f.get("rain") is None else float(np.clip(f["rain"], 0, 30) / 30)
        mean = max(0.0, float(row @ w) * s_)
        sd = sigma * s_
        df.loc[day, "demand"] = mean
        out.append({"date": day.strftime("%Y-%m-%d"), "mean": round(mean, 2), "sd": round(sd, 3),
                    "low": round(max(0, mean - 1.2816 * sd), 1), "high": round(mean + 1.2816 * sd, 1),
                    "recommended": int(round(max(0, mean + buffer_sd * sd)))})
    return out


# ----------------------------------------------------------------------------- backtesting
def backtest(clients, folds=4, horizon=7):
    """Rolling-origin, day-ahead evaluation of several models on the most recent weeks."""
    rows = []
    for ci, c in enumerate(clients):
        for item in c.get("items", []):
            X, y, s, d = featurize(frame(item.get("series", [])))
            if len(X) < 28:
                continue
            X = X.assign(_c=ci, _s=s, _d=d, _y=y)
            rows.append(X)
    if not rows:
        return None
    A = pd.concat(rows).sort_index()
    end = A.index.max()
    res = {m: {"abs": 0.0, "n": 0, "ape": [], "cover": 0} for m in ["ma7", "naive7", "linear_central", "linear_fl", "gbm", "random_forest"]}
    for k in range(folds, 0, -1):
        cut = end - pd.Timedelta(days=k * horizon - 1)
        stop = cut + pd.Timedelta(days=horizon)
        tr, te = A[A.index < cut], A[(A.index >= cut) & (A.index < stop)]
        if len(tr) < 30 or te.empty:
            continue
        Xtr, ytr = tr[FEATURES].values, tr["_y"].values
        Xte, s, dem = te[FEATURES].values, te["_s"].values, te["_d"].values
        preds = {"ma7": np.ones(len(te)), "naive7": te["lag7"].values}
        preds["linear_central"] = Ridge(alpha=1e-2, fit_intercept=False).fit(Xtr, ytr).predict(Xte)
        # federated on the same cut: one client per organisation
        cl = [(Xtr[tr["_c"].values == c], ytr[tr["_c"].values == c]) for c in np.unique(tr["_c"].values)]
        w = init_w()
        for r in range(15):
            ups = [(local_train(w, cx, cy, 3, 0.05, seed=r)[0], len(cy)) for cx, cy in cl if len(cy)]
            N = sum(n for _, n in ups)
            w = sum(wl * n / N for wl, n in ups)
        preds["linear_fl"] = Xte @ w
        gb = GradientBoostingRegressor(n_estimators=150, max_depth=3, learning_rate=0.05, subsample=0.8, random_state=0).fit(Xtr, ytr)
        preds["gbm"] = gb.predict(Xte)
        lo = GradientBoostingRegressor(loss="quantile", alpha=0.1, n_estimators=120, max_depth=3, random_state=0).fit(Xtr, ytr).predict(Xte)
        hi = GradientBoostingRegressor(loss="quantile", alpha=0.9, n_estimators=120, max_depth=3, random_state=0).fit(Xtr, ytr).predict(Xte)
        preds["random_forest"] = RandomForestRegressor(n_estimators=120, min_samples_leaf=3, random_state=0, n_jobs=1).fit(Xtr, ytr).predict(Xte)
        resid = ytr - Ridge(alpha=1e-2, fit_intercept=False).fit(Xtr, ytr).predict(Xtr)
        sig = float(np.sqrt(np.mean(resid ** 2)))
        for m, p in preds.items():
            pm = np.maximum(0, p * s)
            res[m]["abs"] += float(np.abs(pm - dem).sum())
            res[m]["n"] += len(dem)
            nz = dem > 0
            res[m]["ape"] += list(np.abs(pm[nz] - dem[nz]) / dem[nz])
            if m == "gbm":
                res[m]["cover"] += int(((lo * s <= dem) & (dem <= hi * s)).sum())
            elif m in ("linear_central", "linear_fl"):
                res[m]["cover"] += int((np.abs(pm - dem) <= 1.2816 * sig * s).sum())
    out = []
    for m, r in res.items():
        if not r["n"]:
            continue
        out.append({"model": m, "mae": r["abs"] / r["n"], "mape": float(np.mean(r["ape"]) * 100) if r["ape"] else None,
                    "interval_coverage": (r["cover"] / r["n"]) if m in ("gbm", "linear_central", "linear_fl") else None, "n": r["n"]})
    out.sort(key=lambda x: x["mae"])
    return {"folds": folds, "horizon_days": horizon, "results": out, "best": out[0]["model"] if out else None}


# ----------------------------------------------------------------------------- images
def _png_b64(img):
    b = io.BytesIO()
    img.save(b, format="PNG", optimize=True)
    return base64.b64encode(b.getvalue()).decode()


def process_logo(data_b64, remove_bg=True, tolerance=38):
    raw = base64.b64decode(data_b64.split(",")[-1])
    img = Image.open(io.BytesIO(raw))
    img.load()
    img = img.convert("RGBA")
    if max(img.size) > 2000:
        img.thumbnail((2000, 2000))
    a = np.array(img).astype(np.int16)
    alpha = a[:, :, 3]
    # only a really transparent image skips removal (a few soft edge pixels do not count)
    already = (alpha < 8).mean() > 0.02
    removed = False
    reason = "disabled" if not remove_bg else ("already_transparent" if already else "none")
    if remove_bg and not already:
        h, w = a.shape[:2]
        # sample the whole border, so gradients and textured backgrounds are covered, not just one colour
        ring = np.concatenate([a[0, :, :3], a[-1, :, :3], a[:, 0, :3], a[:, -1, :3]]).astype(float)
        step = max(1, len(ring) // 600)
        palette = ring[::step]
        from scipy.spatial import cKDTree
        tree = cKDTree(palette)
        flat = a[:, :, :3].reshape(-1, 3).astype(float)
        dist, _ = tree.query(flat, k=1)
        dist = dist.reshape(h, w)
        near = dist < tolerance
        lab, _ = ndimage.label(near)
        edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
        bgmask = np.isin(lab, list(edge))
        if bgmask.mean() > 0.05:  # only if the background really surrounds the logo
            soft = np.clip((dist - tolerance) / 24, 0, 1)
            new_alpha = np.where(bgmask, 0, 255).astype(float)
            edge_ring = ndimage.binary_dilation(bgmask, iterations=2) & ~bgmask
            new_alpha[edge_ring] = (soft[edge_ring] * 255)
            a[:, :, 3] = np.minimum(alpha, new_alpha).astype(np.int16)
            removed = True
            reason = "removed"
        else:
            reason = "no_surrounding_background"
    out = Image.fromarray(a.clip(0, 255).astype(np.uint8), "RGBA")
    bbox = out.getchannel("A").point(lambda v: 255 if v > 10 else 0).getbbox()
    if bbox:
        out = out.crop(bbox)
    w, h = out.size
    pad = int(max(w, h) * 0.04)
    canvas = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    canvas.paste(out, (pad, pad))
    logo = canvas.copy()
    logo.thumbnail((1024, 1024), Image.LANCZOS)

    def square(size, margin=0.08):
        side = max(canvas.size)
        sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        sq.paste(canvas, ((side - canvas.size[0]) // 2, (side - canvas.size[1]) // 2))
        inner = int(size * (1 - 2 * margin))
        icon = sq.resize((inner, inner), Image.LANCZOS)
        final = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        final.paste(icon, ((size - inner) // 2, (size - inner) // 2), icon)
        return final

    icons = {str(s): _png_b64(square(s, 0.04 if s <= 32 else 0.08)) for s in (16, 32, 48, 180, 192, 512)}
    ico = io.BytesIO()
    square(64, 0.04).save(ico, format="ICO", sizes=[(16, 16), (32, 32), (48, 48)])
    # how dark the logo is → the frontend decides if it needs a light plate on dark themes
    px = np.array(logo).astype(float)
    vis = px[:, :, 3] > 128
    lum = float((0.2126 * px[:, :, 0] + 0.7152 * px[:, :, 1] + 0.0722 * px[:, :, 2])[vis].mean() / 255) if vis.any() else 0.5
    return {"logo": _png_b64(logo), "width": logo.size[0], "height": logo.size[1], "icons": icons,
            "favicon_ico": base64.b64encode(ico.getvalue()).decode(), "background_removed": removed, "background_reason": reason, "had_transparency": bool(already), "luminance": round(lum, 3)}


def reencode(data_b64, max_side=2400):
    """Decode and re-save an uploaded image: drops anything hidden in the file and strips metadata."""
    raw = base64.b64decode(data_b64.split(",")[-1])
    img = Image.open(io.BytesIO(raw))
    img.load()
    fmt = "PNG" if img.mode in ("RGBA", "LA", "P") else "JPEG"
    img = img.convert("RGBA" if fmt == "PNG" else "RGB")
    img.thumbnail((max_side, max_side), Image.LANCZOS)
    b = io.BytesIO()
    img.save(b, format=fmt, optimize=True, **({"quality": 86} if fmt == "JPEG" else {}))
    return {"data": base64.b64encode(b.getvalue()).decode(), "format": fmt.lower(), "width": img.size[0], "height": img.size[1]}


# ----------------------------------------------------------------------------- HTTP API
async def body(request: Request):
    raw = await request.body()
    if len(raw) > MAX_BODY:
        raise ValueError("payload too large")
    return await request.json() if raw else {}


def handler(fn):
    async def wrap(request):
        try:
            return JSONResponse(fn(await body(request)))
        except ValueError as e:
            return JSONResponse({"error": str(e)}, status_code=400)
        except Exception as e:  # noqa: BLE001
            return JSONResponse({"error": f"{type(e).__name__}: {e}"}, status_code=500)
    return wrap


def _image_tools():
    # v1.09: what "Remove text" on slides can use (OpenCV fills boxes; Tesseract suggests them)
    try:
        import cv2  # noqa: F401
        cv = True
    except ImportError:
        cv = False
    import shutil as _sh
    return {"opencv": cv, "tesseract": bool(_sh.which("tesseract"))}


def health(_req):
    return JSONResponse({"ok": True, "service": "wasteless-ai", "pandas": pd.__version__, "numpy": np.__version__, "sklearn": sklearn.__version__, "features": FEATURES, "image_tools": _image_tools()})


def train_ep(b):
    p = b.get("params", {})
    clients = b.get("clients", [])
    if b.get("mode") == "centralized":
        w, sigma, metrics, history, n = centralised(clients, p.get("test_days", 14))
    else:
        w, sigma, metrics, history, n = fedavg(clients, int(p.get("rounds", 20)), int(p.get("local_epochs", 3)), float(p.get("lr", 0.05)),
                                                float(p.get("dp_noise", 0)), float(p.get("clip_norm", 5)), p.get("test_days", 14))
    metrics.update({"clients": len(clients), "train_samples": n, "features": FEATURES, "engine": "python"})
    return {"weights": [float(x) for x in w], "sigma": sigma, "metrics": metrics, "history": history}


def forecast_ep(b):
    w = np.array(b["weights"], dtype=float)
    if len(w) < DIM:  # older 11-feature models: missing weather weights = 0
        w = np.concatenate([w, np.zeros(DIM - len(w))])
    return {"items": [{"item_id": it.get("item_id"), "days": forecast_item(w, float(b["sigma"]), it, int(b.get("days", 7)), float(b.get("buffer_sd", 0.25)))}
                      for it in b.get("items", [])]}


def backtest_ep(b):
    r = backtest(b.get("clients", []), int(b.get("folds", 4)), int(b.get("horizon", 7)))
    if r is None:
        raise ValueError("not enough history for backtesting (each item needs about 4 weeks)")
    return r


import studio  # noqa: E402  (AI Studio: images, posters, documents, animation, OCR, Excel)

app = Starlette(routes=[
    Route("/v1/studio/image/edit", handler(studio.edit_image), methods=["POST"]),
    Route("/v1/studio/poster", handler(studio.poster), methods=["POST"]),
    Route("/v1/studio/document", handler(studio.document), methods=["POST"]),
    Route("/v1/studio/animation", handler(studio.animation), methods=["POST"]),
    Route("/v1/studio/ocr", handler(studio.ocr), methods=["POST"]),
    Route("/v1/image/text-boxes", handler(studio.text_boxes), methods=["POST"]),
    Route("/v1/image/remove-text", handler(studio.remove_text), methods=["POST"]),
    Route("/v1/import/xlsx", handler(studio.xlsx_rows), methods=["POST"]),
    Route("/health", health),
    Route("/v1/train", handler(train_ep), methods=["POST"]),
    Route("/v1/forecast", handler(forecast_ep), methods=["POST"]),
    Route("/v1/backtest", handler(backtest_ep), methods=["POST"]),
    Route("/v1/image/logo", handler(lambda b: process_logo(b["data"], b.get("remove_bg", True), int(b.get("tolerance", 38)))), methods=["POST"]),
    Route("/v1/image/reencode", handler(lambda b: reencode(b["data"])), methods=["POST"]),
], middleware=[Middleware(TrustedHostMiddleware, allowed_hosts=[h.strip() for h in os.environ.get("AI_ALLOWED_HOSTS", "127.0.0.1,localhost,ai,ai-service,wasteless-ai-svc,*.internal").split(",") if h.strip()])])
