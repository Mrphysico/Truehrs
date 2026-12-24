"""Threaded camera reader supporting webcam indices and RTSP streams.

Always keeps only the latest frame so recognition never lags behind, and
automatically reconnects if the stream drops.
"""

from __future__ import annotations

import os
import threading
import time
from typing import Union

import cv2
import numpy as np


def parse_camera_source(source: str | int) -> Union[int, str]:
    """Convert numeric strings like '0' into integer webcam indices."""
    if isinstance(source, int):
        return source
    text = str(source).strip()
    if text.isdigit():
        return int(text)
    return text


class LatestFrameCamera:
    """Background-threaded VideoCapture that exposes only the newest frame."""

    def __init__(
        self,
        source: str | int = 0,
        width: int = 1280,
        height: int = 720,
        reconnect_seconds: float = 2.0,
    ) -> None:
        self.source = parse_camera_source(source)
        self.width = width
        self.height = height
        self.reconnect_seconds = reconnect_seconds

        self._cap: cv2.VideoCapture | None = None
        self._lock = threading.Lock()
        self._latest_frame: np.ndarray | None = None
        self._frame_id: int = 0
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._opened_once = threading.Event()

    def _open_capture(self) -> cv2.VideoCapture | None:
        if isinstance(self.source, int):
            # On Windows, DirectShow (CAP_DSHOW) is faster and avoids MSMF hangs
            backends = [cv2.CAP_DSHOW, cv2.CAP_ANY] if os.name == "nt" else [cv2.CAP_ANY]
            for backend in backends:
                cap = cv2.VideoCapture(self.source, backend)
                if cap.isOpened():
                    if self.width > 0:
                        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.width)
                    if self.height > 0:
                        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.height)
                    return cap
                cap.release()
            return None

        cap = cv2.VideoCapture(self.source)
        if not cap.isOpened():
            cap.release()
            return None
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        return cap

    def start(self, wait_timeout: float = 5.0) -> bool:
        """Start the background capture thread. Returns True if opened quickly."""
        if self._thread is not None and self._thread.is_alive():
            return True
        self._stop_event.clear()
        self._opened_once.clear()
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()
        return self._opened_once.wait(timeout=wait_timeout)

    def _loop(self) -> None:
        while not self._stop_event.is_set():
            cap = self._open_capture()
            if cap is None:
                print(
                    f"[camera] Unable to open source '{self.source}'. "
                    f"Retrying in {self.reconnect_seconds:.1f}s..."
                )
                self._stop_event.wait(self.reconnect_seconds)
                continue

            self._cap = cap
            self._opened_once.set()
            actual_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            actual_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            print(f"[camera] Connected to '{self.source}' ({actual_w}x{actual_h}).")

            while not self._stop_event.is_set():
                ok, frame = cap.read()
                if not ok or frame is None:
                    print(
                        f"[camera] Stream dropped on '{self.source}'. "
                        f"Reconnecting in {self.reconnect_seconds:.1f}s..."
                    )
                    break
                with self._lock:
                    self._latest_frame = frame
                    self._frame_id += 1

            cap.release()
            self._cap = None
            if not self._stop_event.is_set():
                self._stop_event.wait(self.reconnect_seconds)

    def read_latest(
        self, last_frame_id: int = -1, copy: bool = True
    ) -> tuple[int, np.ndarray | None]:
        """Return (frame_id, frame) only if newer than `last_frame_id`."""
        with self._lock:
            if self._latest_frame is None or self._frame_id == last_frame_id:
                return self._frame_id, None
            frame = self._latest_frame.copy() if copy else self._latest_frame
            return self._frame_id, frame

    def stop(self) -> None:
        """Stop capture thread and release camera resources."""
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=3.0)
            self._thread = None
        if self._cap is not None:
            self._cap.release()
            self._cap = None

    def is_running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def __enter__(self) -> "LatestFrameCamera":
        self.start()
        return self

    def __exit__(self, *args: object) -> None:
        self.stop()
