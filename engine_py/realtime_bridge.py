"""Real-time WebSocket + UDP JSON + OSC streamer for Unity, Godot, and Web Demo."""

from __future__ import annotations

import argparse
import asyncio
import json
import socket
import struct
import time
from typing import Iterable

import numpy as np
import websockets

from .dsp_core import FrameFeatures, StreamingAnalyzer, decode_audio_file


def _pad_osc_str(s: str) -> bytes:
    raw = s.encode("utf-8") + b"\x00"
    pad = (4 - (len(raw) % 4)) % 4
    return raw + (b"\x00" * pad)


def encode_osc_message(address: str, *args: float | int) -> bytes:
    """Encode a minimal OSC 1.0 UDP packet using only Python stdlib."""
    tags = [","]
    payload = bytearray()
    for arg in args:
        if isinstance(arg, bool) or isinstance(arg, int):
            tags.append("i")
            payload.extend(struct.pack(">i", int(arg)))
        else:
            tags.append("f")
            payload.extend(struct.pack(">f", float(arg)))
    return _pad_osc_str(address) + _pad_osc_str("".join(tags)) + bytes(payload)


class Broadcaster:
    """Broadcasts FrameFeatures simultaneously to WebSocket clients, UDP JSON, and OSC."""

    def __init__(
        self,
        ws_host: str = "127.0.0.1",
        ws_port: int = 8765,
        udp_host: str = "127.0.0.1",
        udp_json_port: int = 9001,
        osc_port: int = 9002,
    ) -> None:
        self.ws_host = ws_host
        self.ws_port = ws_port
        self.udp_target = (udp_host, udp_json_port)
        self.osc_target = (udp_host, osc_port)
        self.udp_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.clients: set[websockets.WebSocketServerProtocol] = set()

    async def ws_handler(self, websocket: websockets.WebSocketServerProtocol) -> None:
        self.clients.add(websocket)
        try:
            await websocket.wait_closed()
        finally:
            self.clients.discard(websocket)

    async def emit(self, feat: FrameFeatures) -> None:
        payload_dict = feat.to_dict()
        text = json.dumps(payload_dict, separators=(",", ":"))
        raw = text.encode("utf-8")

        # 1) UDP JSON for Godot PacketPeerUDP / Unity UdpClient
        self.udp_sock.sendto(raw, self.udp_target)

        # 2) Binary OSC /heartbeat/frame (audio + physics/chemistry fields)
        osc_pkt = encode_osc_message(
            "/heartbeat/frame",
            feat.heartbeat,
            feat.rms,
            feat.sub_bass,
            feat.bass,
            feat.mid,
            feat.high,
            1 if feat.beat else 0,
            feat.bpm,
            feat.temp_k,
            feat.reaction_rate,
            feat.adrenaline,
        )
        self.udp_sock.sendto(osc_pkt, self.osc_target)

        # 3) WebSocket broadcast for Web Demo
        if self.clients:
            await asyncio.gather(
                *(c.send(text) for c in list(self.clients)),
                return_exceptions=True,
            )


async def stream_audio_file(
    audio_path: str,
    broadcaster: Broadcaster,
    loop_track: bool = True,
    n_fft: int = 2048,
    hop_size: int = 512,
) -> None:
    """Replay a decoded audio file in real-time cadence, streaming DSP frames."""
    mono, sr = decode_audio_file(audio_path)
    analyzer = StreamingAnalyzer(sample_rate=sr, n_fft=n_fft, hop_size=hop_size)
    hop_s = hop_size / sr

    while True:
        start_wall = time.perf_counter()
        n_frames = 1 + (len(mono) - n_fft) // hop_size
        for i in range(n_frames):
            t_audio = (i * hop_size + n_fft / 2.0) / sr
            frame = mono[i * hop_size : i * hop_size + n_fft]
            feat = analyzer.process_frame(frame, t_audio)
            await broadcaster.emit(feat)

            target_wall = start_wall + (i + 1) * hop_s
            sleep_s = target_wall - time.perf_counter()
            if sleep_s > 0.001:
                await asyncio.sleep(sleep_s)
        if not loop_track:
            break


async def stream_microphone(
    broadcaster: Broadcaster,
    sample_rate: int = 48000,
    n_fft: int = 2048,
    hop_size: int = 512,
) -> None:
    """Capture live system/mic audio via sounddevice and stream DSP frames (<15ms hop)."""
    import sounddevice as sd

    analyzer = StreamingAnalyzer(sample_rate=sample_rate, n_fft=n_fft, hop_size=hop_size)
    ring = np.zeros(n_fft, dtype=np.float32)
    queue: asyncio.Queue[np.ndarray] = asyncio.Queue(maxsize=32)
    loop = asyncio.get_running_loop()

    def audio_cb(indata: np.ndarray, frames: int, _time_info, _status) -> None:
        mono_chunk = np.mean(indata, axis=1).astype(np.float32)
        loop.call_soon_threadsafe(_enqueue_drop_oldest, queue, mono_chunk)

    t0 = time.perf_counter()
    with sd.InputStream(
        samplerate=sample_rate,
        channels=1,
        blocksize=hop_size,
        dtype="float32",
        callback=audio_cb,
    ):
        while True:
            chunk = await queue.get()
            shift = min(len(chunk), n_fft)
            ring = np.roll(ring, -shift)
            ring[-shift:] = chunk[-shift:]
            feat = analyzer.process_frame(ring, time.perf_counter() - t0)
            await broadcaster.emit(feat)


def _enqueue_drop_oldest(queue: asyncio.Queue[np.ndarray], item: np.ndarray) -> None:
    if queue.full():
        try:
            queue.get_nowait()
        except asyncio.QueueEmpty:
            pass
    queue.put_nowait(item)


async def run_server(args: argparse.Namespace) -> None:
    broadcaster = Broadcaster(
        ws_host=args.ws_host,
        ws_port=args.ws_port,
        udp_host=args.udp_host,
        udp_json_port=args.udp_port,
        osc_port=args.osc_port,
    )
    async with websockets.serve(broadcaster.ws_handler, args.ws_host, args.ws_port):
        print(
            f"[Sonic Heartbeat Live]\n"
            f"  WebSocket : ws://{args.ws_host}:{args.ws_port}\n"
            f"  UDP JSON  : {args.udp_host}:{args.udp_port}\n"
            f"  OSC UDP   : {args.udp_host}:{args.osc_port} (/heartbeat/frame)"
        )
        if args.audio:
            print(f"  Source    : file replay ({args.audio})")
            await stream_audio_file(args.audio, broadcaster, loop_track=not args.no_loop)
        else:
            print("  Source    : live microphone / loopback input")
            await stream_microphone(broadcaster, sample_rate=args.sr)


def main() -> None:
    parser = argparse.ArgumentParser(description="Real-time audio DSP bridge for games.")
    parser.add_argument("--audio", default=None, help="Audio file to stream in real time (omit for live mic)")
    parser.add_argument("--no-loop", action="store_true", help="Stop after one playback pass")
    parser.add_argument("--sr", type=int, default=48000, help="Mic sample rate (Hz)")
    parser.add_argument("--ws-host", default="127.0.0.1")
    parser.add_argument("--ws-port", type=int, default=8765)
    parser.add_argument("--udp-host", default="127.0.0.1")
    parser.add_argument("--udp-port", type=int, default=9001)
    parser.add_argument("--osc-port", type=int, default=9002)
    args = parser.parse_args()
    asyncio.run(run_server(args))


if __name__ == "__main__":
    main()
