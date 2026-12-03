"""Host-computer audio cues.

Tones are synthesized into small WAV files (cached in the temp folder) and
played with winsound asynchronously, so a sound never blocks the robot worker
and Stop can cut it off immediately. On non-Windows machines (or when sounds
are disabled) every call is a silent no-op, which keeps tests portable.
"""

from __future__ import annotations

import hashlib
import math
import struct
import tempfile
import wave
from pathlib import Path

from config import Sound

try:
    import winsound  # Windows only
except ImportError:  # pragma: no cover - non-Windows
    winsound = None

RATE = 22050
CACHE_DIR = Path(tempfile.gettempdir()) / "bison-guide-sounds"


def render(sound: Sound, volume: float) -> Path:
    """Write the sound to a WAV file (cached by content) and return its path."""
    key = hashlib.sha1(repr((sound, round(volume, 3))).encode()).hexdigest()[:16]
    path = CACHE_DIR / f"{key}.wav"
    if path.exists():
        return path
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    frames = bytearray()
    amp = 32767 * max(0.0, min(volume, 1.0))
    for _ in range(sound.repeat):
        for freq, ms in sound.notes:
            n = int(RATE * ms / 1000)
            fade = max(1, min(int(RATE * 0.01), n // 2))  # 10 ms fade: no clicks
            for i in range(n):
                env = min(1.0, i / fade, (n - i) / fade)
                v = amp * env * math.sin(2 * math.pi * freq * i / RATE) if freq else 0.0
                frames += struct.pack("<h", int(v))
    tmp = path.with_suffix(".tmp")
    with wave.open(str(tmp), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(bytes(frames))
    tmp.replace(path)
    return path


def duration(sound: Sound) -> float:
    return sound.repeat * sum(ms for _, ms in sound.notes) / 1000


class Speaker:
    def __init__(self) -> None:
        self.available = winsound is not None

    def play(self, sound: Sound | None, volume: float, enabled: bool) -> bool:
        """Start playing without blocking. Returns True if a sound was started."""
        if not (sound and sound.notes and enabled and self.available):
            return False
        try:
            path = render(sound, volume)
            winsound.PlaySound(str(path), winsound.SND_FILENAME | winsound.SND_ASYNC | winsound.SND_NODEFAULT)
            return True
        except Exception:  # audio must never break a safety demo
            return False

    def stop(self) -> None:
        if self.available:
            try:
                winsound.PlaySound(None, 0)
            except Exception:
                pass
