"""LibriTTS-R konuşmacılarını tarar: medyan F0 (perde), spektral merkez (parlaklık), konuşma hızı.
Sonuç cache/speakers.json — karakter seslerinin seçimi bu ölçümlere dayanır (gen_voice.py)."""
import json, sys, time
from pathlib import Path
import numpy as np
from voicelib import TurkishVoice, f0_track, centroid

HERE = Path(__file__).resolve().parent
step = int(sys.argv[1]) if len(sys.argv) > 1 else 4
tv = TurkishVoice()
text = 'Hazır mısın? Bu maçı biz kazanacağız!'
res = {}
t0 = time.time()
for sp in range(0, tv.cfg['num_speakers'], step):
    a = tv.synth(text, sp)
    f0 = f0_track(a, tv.sr)
    if len(f0) < 10:
        continue
    res[sp] = {'f0': round(float(np.median(f0)), 1), 'f0_iqr': round(float(np.percentile(f0, 75) - np.percentile(f0, 25)), 1),
               'centroid': round(centroid(a, tv.sr), 0), 'dur': round(len(a) / tv.sr, 2), 'rms': round(float(np.sqrt(np.mean(a ** 2))), 4)}
(HERE / 'cache').mkdir(exist_ok=True)
(HERE / 'cache' / 'speakers.json').write_text(json.dumps(res, indent=0))
f0s = np.array([v['f0'] for v in res.values()])
print(f'{len(res)} konuşmacı, {time.time() - t0:.0f}s; F0<145: {(f0s < 145).sum()}  F0>175: {(f0s > 175).sum()}  bilinmeyen fonem: {sorted(tv.unknown)}')
