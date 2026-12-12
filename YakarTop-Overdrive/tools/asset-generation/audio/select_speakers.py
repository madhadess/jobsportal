"""Karakter sesleri için konuşmacı seçimi: perde (F0) ve parlaklık filtresinden geçen adayları
6 test replikinde Whisper CER ile puanlar. Sonuç cache/speaker_scores.json."""
import json, sys, time
from pathlib import Path
import numpy as np
from voicelib import TurkishVoice
from check_voice import transcribe, cer

HERE = Path(__file__).resolve().parent
sp = json.loads((HERE / 'cache' / 'speakers.json').read_text())
tv = TurkishVoice()
lines = ['Şimşek çakmaya hazır!', 'Zaman benim elimde.', 'Işık seninle olsun!', 'Kimse beni durduramaz!', 'Rüzgârla dans et!', 'Bir dahaki sefere.']
male = sorted([k for k, v in sp.items() if v['f0'] < 150], key=lambda k: sp[k]['f0'])
fem = sorted([k for k, v in sp.items() if v['f0'] > 180 and v['f0_iqr'] < 120], key=lambda k: sp[k]['f0'])
# perde aralığına yayılmış adaylar
pick = lambda arr, n: [arr[int(i)] for i in np.linspace(0, len(arr) - 1, min(n, len(arr)))]
cands = pick(male, int(sys.argv[1]) if len(sys.argv) > 1 else 18) + pick(fem, int(sys.argv[2]) if len(sys.argv) > 2 else 14)
out = json.loads((HERE / 'cache' / 'speaker_scores.json').read_text()) if (HERE / 'cache' / 'speaker_scores.json').exists() else {}
t0 = time.time()
for k in cands:
    if k in out:
        continue
    cs = [cer(ln, transcribe(tv.synth(ln, int(k), length_scale=1.1, noise_scale=0.5), tv.sr)) for ln in lines]
    out[k] = {**sp[k], 'cer': round(float(np.mean(cs)), 3), 'gender': 'm' if sp[k]['f0'] < 150 else 'f'}
    print(k, out[k], flush=True)
    (HERE / 'cache' / 'speaker_scores.json').write_text(json.dumps(out, indent=0))
(HERE / 'cache' / 'speaker_scores.json').write_text(json.dumps(out, indent=0))
print('süre', round(time.time() - t0))
