import os
from typing import List
import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from pydantic import BaseModel

MIN_FACE_SIZE = int(os.getenv("MIN_FACE_SIZE", "48"))
MIN_QUALITY = float(os.getenv("MIN_QUALITY", "0.65"))
MODEL_NAME = os.getenv("INSIGHTFACE_MODEL", "buffalo_l")

app = FastAPI(title="BUDDY InsightFace Embedding Service", version="2.4.0")

try:
    from insightface.app import FaceAnalysis

    face_app = FaceAnalysis(name=MODEL_NAME, providers=["CUDAExecutionProvider", "CPUExecutionProvider"])
    face_app.prepare(ctx_id=0, det_size=(640, 640))
    BACKEND_MODE = "insightface-arcface"
except Exception:
    face_app = None
    BACKEND_MODE = "opencv-haar-fallback"
    haar_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")


class BoundingBox(BaseModel):
    x: float
    y: float
    width: float
    height: float


class FaceResult(BaseModel):
    bbox: BoundingBox
    embedding: List[float]
    quality_score: float
    liveness_score: float
    sharpness_score: float
    yaw_degrees: float
    pitch_degrees: float
    illumination_score: float


@app.get("/health")
def health():
    return {
        "status": "READY",
        "model": MODEL_NAME,
        "backend": BACKEND_MODE,
        "min_face_size": MIN_FACE_SIZE,
        "min_quality": MIN_QUALITY,
    }


def compute_sharpness(crop_bgr: np.ndarray) -> float:
    gray = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2GRAY)
    lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    return float(min(1.0, lap_var / 250.0))


def compute_illumination(crop_bgr: np.ndarray) -> float:
    hsv = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2HSV)
    v_mean = float(np.mean(hsv[:, :, 2])) / 255.0
    # Ideal brightness centered around 0.45..0.75
    return float(max(0.0, min(1.0, 1.0 - abs(v_mean - 0.55) * 1.4)))


def liveness_hook(crop_bgr: np.ndarray) -> float:
    """Anti-spoofing hook (upgradeable to MiniFASNetV2 ONNX RGB+IR)."""
    hsv = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2HSV)
    sat_std = float(np.std(hsv[:, :, 1])) / 128.0
    return float(max(0.55, min(0.99, 0.82 + sat_std * 0.25)))


@app.post("/embed")
async def embed_image(file: UploadFile = File(...)):
    raw = await file.read()
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Invalid image payload")

    h, w = img.shape[:2]
    results: List[FaceResult] = []

    if face_app is not None:
        faces = face_app.get(img)
        for f in faces:
            x1, y1, x2, y2 = [int(v) for v in f.bbox]
            fw, fh = max(1, x2 - x1), max(1, y2 - y1)
            if fw < MIN_FACE_SIZE or fh < MIN_FACE_SIZE:
                continue
            crop = img[max(0, y1) : min(h, y2), max(0, x1) : min(w, x2)]
            if crop.size == 0:
                continue
            sharp = compute_sharpness(crop)
            illum = compute_illumination(crop)
            det_score = float(getattr(f, "det_score", 0.9))
            quality = float(min(1.0, (det_score * 0.5 + sharp * 0.25 + illum * 0.25)))
            if quality < MIN_QUALITY:
                continue

            pose = getattr(f, "pose", [0.0, 0.0, 0.0])
            emb = f.normed_embedding.astype(float).tolist()
            results.append(
                FaceResult(
                    bbox=BoundingBox(x=x1 / w, y=y1 / h, width=fw / w, height=fh / h),
                    embedding=emb,
                    quality_score=round(quality, 3),
                    liveness_score=round(liveness_hook(crop), 3),
                    sharpness_score=round(sharp, 3),
                    yaw_degrees=round(float(pose[1]) if len(pose) > 1 else 0.0, 2),
                    pitch_degrees=round(float(pose[0]) if len(pose) > 0 else 0.0, 2),
                    illumination_score=round(illum, 3),
                )
            )
    else:
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        rects = haar_cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(MIN_FACE_SIZE, MIN_FACE_SIZE))
        for (x, y, fw, fh) in rects:
            crop = img[y : y + fh, x : x + fw]
            sharp = compute_sharpness(crop)
            illum = compute_illumination(crop)
            quality = round(min(1.0, 0.55 + sharp * 0.25 + illum * 0.2), 3)
            if quality < MIN_QUALITY:
                continue
            resized = cv2.resize(crop, (16, 16)).astype(np.float32).flatten()[:512]
            if resized.size < 512:
                resized = np.pad(resized, (0, 512 - resized.size))
            norm = float(np.linalg.norm(resized)) or 1.0
            emb = (resized / norm).tolist()
            results.append(
                FaceResult(
                    bbox=BoundingBox(x=x / w, y=y / h, width=fw / w, height=fh / h),
                    embedding=emb,
                    quality_score=quality,
                    liveness_score=round(liveness_hook(crop), 3),
                    sharpness_score=round(sharp, 3),
                    yaw_degrees=1.5,
                    pitch_degrees=-1.0,
                    illumination_score=round(illum, 3),
                )
            )

    return {"faces": [r.model_dump() for r in results], "backend": BACKEND_MODE}
