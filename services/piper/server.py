"""Piper TTS REST API wrapper — serves neural text-to-speech over HTTP."""
import io
import wave
import subprocess
import tempfile
import os
from flask import Flask, request, jsonify, send_file

app = Flask(__name__)

# Download voice on first request if not present
VOICE = os.environ.get("PIPER_VOICE", "en_US-lessac-medium")
VOICE_DIR = "/app/voices"
os.makedirs(VOICE_DIR, exist_ok=True)


def ensure_voice():
    """Check voice model is present and return its path."""
    onnx_path = os.path.join(VOICE_DIR, f"{VOICE}.onnx")
    if not os.path.exists(onnx_path):
        print(f"WARNING: Voice model not found at {onnx_path}")
    return onnx_path

ONNX_PATH = ensure_voice()


@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok", "voice": VOICE})


@app.route("/tts", methods=["POST"])
def tts():
    data = request.get_json(silent=True) or {}
    text = data.get("text", "").strip()
    if not text:
        return jsonify({"error": "text required"}), 400

    # Limit text length to prevent abuse
    text = text[:2000]

    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_path = tmp.name

        result = subprocess.run(
            ["piper", "--model", ONNX_PATH,
             "--output_file", tmp_path],
            input=text.encode("utf-8"),
            capture_output=True,
            timeout=30,
        )

        if result.returncode != 0:
            return jsonify({"error": result.stderr.decode()[:500]}), 500

        return send_file(
            tmp_path,
            mimetype="audio/wav",
            as_attachment=False,
            download_name="speech.wav",
        )
    except subprocess.TimeoutExpired:
        return jsonify({"error": "TTS timeout"}), 504
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except:
                pass


@app.route("/voices", methods=["GET"])
def voices():
    """List available voices."""
    try:
        result = subprocess.run(
            ["piper", "--list-voices", "--download-dir", VOICE_DIR],
            capture_output=True, text=True, timeout=10,
        )
        lines = [l.strip() for l in result.stdout.split("\n") if l.strip()]
        return jsonify({"voices": lines[:50]})
    except:
        return jsonify({"voices": [VOICE]})


if __name__ == "__main__":
    print(f"Piper TTS server starting with voice: {VOICE}")
    ensure_voice()
    app.run(host="0.0.0.0", port=5100)
