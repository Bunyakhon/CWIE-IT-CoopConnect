"""Optional local E5 encoder. No remote loading, downloads or paid APIs."""
from functools import lru_cache
from threading import Lock

import numpy as np

from app.core.config import settings

MODEL_NAME = 'intfloat/multilingual-e5-small'
CALIBRATION = {'method': 'clamp((cosine - 0.70) / 0.30, 0, 1)', 'zero_anchor': 0.70,
               'one_anchor': 1.0, 'empirically_fitted': False,
               'meaning': 'fixed similarity anchors, not hiring probability or a 70% score floor'}
_lock = Lock()

@lru_cache(maxsize=1)
def local_model():
    location = settings.MATCHING_MODEL_PATH
    if not location.is_dir() or not (location / 'config.json').is_file():
        return None, 'local_model_missing'
    try:
        from sentence_transformers import SentenceTransformer
        model = SentenceTransformer(str(location), device='cpu', local_files_only=True, trust_remote_code=False)
        model.max_seq_length = 512
        return model, 'ready'
    except Exception:
        # No CV text/config/secrets in logs or errors. Restart after provisioning/recovery.
        return None, 'local_model_unavailable'

def calibrate(cosine):
    value = float(cosine)
    if not np.isfinite(value):
        raise ValueError('non-finite cosine')
    return max(0.0, min(1.0, (value - CALIBRATION['zero_anchor']) / (CALIBRATION['one_anchor'] - CALIBRATION['zero_anchor'])))

def encode_pairs(pairs):
    """Batch only approved technical projections and normalized desired titles."""
    if not pairs:
        return {}, {'name': MODEL_NAME, 'available': False, 'status': 'no_semantic_inputs', 'local_only': True}
    with _lock:
        model, status = local_model()
        if model is None:
            return {}, {'name': MODEL_NAME, 'available': False, 'status': status, 'local_only': True}
        try:
            # E5 retrieval prefixes are part of the model's input contract.
            queries = list(dict.fromkeys('query: ' + query for query, _ in pairs))
            passages = list(dict.fromkeys('passage: ' + passage for _, passage in pairs))
            texts = queries + passages
            vectors = model.encode(texts, batch_size=32, normalize_embeddings=True, show_progress_bar=False, convert_to_numpy=True)
            if not np.isfinite(vectors).all():
                raise ValueError('invalid embeddings')
            lookup = {text: vector for text, vector in zip(texts, vectors)}
            scores = {(query, passage): calibrate(np.dot(lookup['query: ' + query], lookup['passage: ' + passage])) for query, passage in pairs}
            if not all(np.isfinite(score) for score in scores.values()):
                raise ValueError('invalid embeddings')
            return scores, {'name': MODEL_NAME, 'available': True, 'status': 'ready', 'local_only': True}
        except Exception:
            return {}, {'name': MODEL_NAME, 'available': False, 'status': 'local_inference_failed', 'local_only': True}
